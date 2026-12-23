import 'server-only';
import { randomUUID } from 'node:crypto';
import {
  CURE_GROUNDS,
  CURE_PRIOR_PROCEDURES,
  cureWarningBasis,
  cureWarningBasisProvisional,
  BRIEF_KINDS,
  concludes,
  cureWarningPenalty,
  formatMoroccoDate,
  formatMoroccoTime,
  roleLabelKey,
  type CaseKind,
  type CourtDegree,
  type CureGround,
  type CurePriorProcedure,
  type LegalBasis,
  type RoleCode,
} from '@mahkama/core';
import type { DocumentVisibility } from '@/generated/prisma/enums';
import { translator } from '@/i18n/translate';
import { clock } from '../clock';
import { getDb } from '../db';
import { DocumentGenerationError, generatePdf, type GenerateInput } from '../documents/generate';
import { createCaseDocument, sha256Hex } from '../documents/service';
import { documentStore } from '../documents/store';
import { appendEvent, appendStandaloneEvent, eventTransaction } from '../events/append';
import { dirhamsText } from '../filings/generated';
import { log } from '../log';
import { depositText, expertiseIncidentBody, isExpertiseIncident } from '../expert/print';
import { MINUTES_DOCUMENT, MINUTES_PURPOSE } from '../hearings/minutes';
import { isMinutesAct, MINUTES_ACTS, minutesBody } from '../hearings/print';
import { isPreparationAct, preparationBody, writtenOrderBody } from '../orders/print';
import { isProsecutionAct, prosecutionBody } from '../prosecution/print';
import { EXPERT_SIGNATURE, PARTY_SIGNATURE } from './summons';

// The printed copy of a signed order of the file (decision 113, item 4; Phase 3, lot 4d): the order
// of the assignment of station 3 and the orders of the rapporteur («إنذار بتصحيح المسطرة», lot 4d; the
// summons, its reissue and another channel, lot 4و; «إحالة على النيابة العامة», lot 4ز).
// The order itself is the fixed record its signer signed in the act's transaction (its bytes and
// their hash never change); printing it means generating, in the worker, a PDF of the order from
// that record, from a template whose every value is escaped, with the signature, the stamp, the
// date and hour of the signature, and the hash of the record it copies. The copy joins the file
// linked to the order it attests (attestsDocumentId), at the order's visibility, once: a second run
// finds it and prints nothing. A record whose bytes no longer match their hash is not printed.

const t = translator('ar');

/** What the worker passes to a print: its stop signal, and whether a failure is final. */
export interface PrintContext {
  readonly signal?: AbortSignal;
  readonly lastAttempt: boolean;
}

const ASSIGNMENT_ACTS = ['CONFIRM', 'OTHER', 'CHANGE'] as const;
/** The orders of the rapporteur (lots 4d, 4و and 4ز). */
export const RAPPORTEUR_ACTS = [
  'CURE_DEFECTS',
  'SUMMONS',
  'SUMMONS_REISSUE',
  'SERVICE_CHANNEL',
  'PROSECUTION_REFERRAL',
  'BRIEF_SERVICE',
  'REPLY_DEADLINE',
  'CASE_READY',
  // Lot 4د: the measures of investigation. Every act of a signed order has its text here (tests/architecture/order-acts).
  'INVESTIGATION_ORDER',
  'INVESTIGATION_OTHER_PARTY',
  'INVESTIGATION_ABANDONED',
  'INVESTIGATION_WITHDRAWN',
  'INVESTIGATION_HELD',
  // Lot 4هـ: the rapporteur's towards the expert.
  'MISSION_TRANSMISSION',
  'EXPERT_SHORT_NOTICE',
  // Lot 4و: the expert challenged and replaced, his limit, his report returned, a service exhausted, his fees (the president's
  // ruling on an objection to them included).
  'EXPERT_CHALLENGE_RULING',
  'EXPERT_REPLACEMENT',
  'EXPERT_DEADLINE_EXTENSION',
  'EXPERT_EXTENSION_REFUSED',
  'EXPERT_REPORT_RETURN',
  'EXPERT_SERVICE_EXHAUSTED',
  'EXPERT_FEE_RAISE_DECISION',
  'EXPERT_FEE_ORDER',
  'EXPERT_FEE_RULING',
  'EXPERT_FEE_AUTHORIZATION',
  // Lot 4ز: the file presented to the prosecution, her time, and the plea of incompetence (prosecution/print.ts).
  'FILE_PRESENTATION',
  'PROSECUTION_TIME',
  'INCOMPETENCE_CONFIRMED',
  'INCOMPETENCE_RAISED',
  'INCOMPETENCE_JUDGMENT',
  // Lot 4ح: the orders of the preparation (orders/print.ts).
  'PRODUCTION_ORDER',
  'PRODUCTION_REFUSAL',
  'ORIGINAL_ORDER',
  'FEE_WARNING',
  // Lot 4ك: an order in the judge's own words (orders/print.ts).
  'WRITTEN_ORDER',
] as const;
/** What an expert signs in a file (lot 4هـ): printed as an order is, under its own type. */
export const EXPERT_ACTS = ['EXPERT_ACCEPTANCE', 'EXPERT_DECLINE', 'EXPERT_FEE_RAISE', 'EXPERT_SUMMONS', 'EXPERT_MINUTES', 'EXPERT_REPORT', 'EXPERT_RECUSAL', 'EXPERT_EXTENSION_REQUEST', 'EXPERT_SUPPLEMENT', 'EXPERT_FEE_STATEMENT', 'EXPERT_OWN_FEE_OBJECTION'] as const;
/** What a party or its counsel signs in an expertise (lot 4و), printed under its own type. */
export const PARTY_ACTS = ['EXPERT_CHALLENGE', 'EXPERT_FEE_OBJECTION'] as const;
type OrderAct = (typeof ASSIGNMENT_ACTS)[number] | (typeof RAPPORTEUR_ACTS)[number] | (typeof EXPERT_ACTS)[number] | (typeof PARTY_ACTS)[number] | (typeof MINUTES_ACTS)[number];

interface OrderRecord {
  readonly act: OrderAct;
  readonly [key: string]: unknown;
}

function parseRecord(bytes: Uint8Array): OrderRecord | null {
  try {
    const value = JSON.parse(new TextDecoder().decode(bytes)) as unknown;
    if (typeof value !== 'object' || value === null) return null;
    const act = (value as { act?: unknown }).act;
    return (RAPPORTEUR_ACTS as readonly unknown[]).includes(act) || (ASSIGNMENT_ACTS as readonly unknown[]).includes(act) || (EXPERT_ACTS as readonly unknown[]).includes(act) || (PARTY_ACTS as readonly unknown[]).includes(act) || (MINUTES_ACTS as readonly unknown[]).includes(act) ? (value as OrderRecord) : null;
  } catch {
    return null;
  }
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const texts = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []);

function basisText(basis: LegalBasis | null, fallback: readonly number[]): string {
  const articles = basis?.kind === 'LAW' ? basis.articles : fallback;
  const list = articles.join(t('actions.basis.articleSeparator'));
  const key = articles.length === 1 ? 'actions.basis.article' : articles.length === 2 ? 'actions.basis.articles.two' : 'actions.basis.articles.many';
  return t(key, { articles: list });
}

/** What a printed warning states besides its text (decision 124; review of the grounds, C-1, C-4 and C-5). */
export interface CureOrderTerms {
  /** the basis its job carries, or else the one its grounds and the file's degree give */
  readonly basis: LegalBasis;
  /** no ground chosen gives an article: the basis is the warning's power, «قيمة مؤقتة غير مؤكدة» */
  readonly provisional: boolean;
  /** the law attaches inadmissibility to one of its grounds (arts. 11, 77 and 216) */
  readonly penalty: boolean;
}

/**
 * The basis, its provisional mark and the penalty of a warning, from the codes of its fixed record and
 * the file's degree. An order of before decision 124 has no grounds: it warned of the statements of
 * art. 77 (art. 216 in appeal), and is printed as it was given.
 */
export function cureOrderTerms(record: Readonly<Record<string, unknown>>, kind: CaseKind, basis: LegalBasis | null): CureOrderTerms {
  const recorded = Array.isArray(record.grounds) ? record.grounds : null;
  const grounds: CureGround[] = recorded === null ? ['STATEMENTS'] : CURE_GROUNDS.filter((g) => recorded.includes(g));
  const prior = (CURE_PRIOR_PROCEDURES as readonly unknown[]).includes(record.priorProcedure) ? (record.priorProcedure as CurePriorProcedure) : null;
  const choice = { grounds, priorProcedure: prior };
  return {
    basis: basis ?? cureWarningBasis(choice, kind),
    provisional: grounds.length > 0 && cureWarningBasisProvisional(choice, kind),
    penalty: cureWarningPenalty(grounds),
  };
}

/** «يوم واحد», «يومين», «{n} أيام», «{n} يوما»: the days of a limit in the order's words. */
function daysText(days: number): string {
  if (days === 1) return t('case.cure.days.one');
  if (days === 2) return t('case.cure.days.two');
  return t(days <= 10 ? 'case.cure.days.few' : 'case.cure.days.many', { days });
}

async function userName(userId: string | null): Promise<string> {
  if (!userId) return '';
  return (await getDb().user.findUnique({ where: { id: userId }, select: { fullName: true } }))?.fullName ?? '';
}

interface Body {
  readonly title: string;
  readonly intro: string;
  readonly paragraphs: readonly string[];
  readonly closing: string;
}

/** The orders of lot 4و: the summons and its reissue (arts. 81 and 101), another channel (art. 83). */
function summonsBody(record: OrderRecord, signer: string, signerRole: string, basis: LegalBasis | null): Body {
  const names = texts(record.partyNames);
  const channels = texts(record.channels);
  if (record.act === 'SERVICE_CHANNEL') {
    const channel = text(record.channel);
    return {
      title: t('documents.title.order-copy.SERVICE_CHANNEL'),
      intro: t('documents.orderCopy.channel.intro', {
        judge: signer,
        role: signerRole,
        basis: basisText(basis, [83]),
        parties: names.join(t('documents.orderCopy.separator')),
        channel: t(`documents.orderCopy.channel.by.${channel}`),
      }),
      paragraphs: [t('documents.orderCopy.channel.reason', { reason: text(record.reason) })],
      closing: t('documents.orderCopy.channel.closing'),
    };
  }
  const startsAt = new Date(text(record.hearingStartsAt));
  const valid = !Number.isNaN(startsAt.getTime());
  return {
    title: t(`documents.title.order-copy.${record.act}`),
    intro: t(record.act === 'SUMMONS' ? 'documents.orderCopy.summons.intro' : 'documents.orderCopy.summons.reissueIntro', {
      judge: signer,
      role: signerRole,
      basis: basisText(basis, record.act === 'SUMMONS' ? [81, 101] : [81, 88]),
      date: valid ? formatMoroccoDate(startsAt) : '',
      time: valid ? formatMoroccoTime(startsAt) : '',
      room: text(record.room),
    }),
    paragraphs: names.map((name, i) => t('documents.orderCopy.summons.party', { party: name, channel: t(`case.services.channel.${channels[i] ?? 'BAILIFF'}`) })),
    closing: t('documents.orderCopy.summons.closing'),
  };
}

/** «إحالة على النيابة العامة» (art. 19, item 4, and the article of its ground; lot 4ز): its ground and its reason. */
function referralBody(record: OrderRecord, signer: string, signerRole: string, basis: LegalBasis | null): Body {
  const article = typeof record.article === 'number' ? record.article : 0;
  const item = typeof record.item === 'number' ? record.item : 0;
  const ground = text(record.ground) === 'COMMUNICATION' ? 'COMMUNICATION' : 'PRINCIPAL_PARTY';
  return {
    title: t('documents.title.order-copy.PROSECUTION_REFERRAL'),
    intro: t('documents.orderCopy.referral.intro', {
      judge: signer,
      role: signerRole,
      basis: basisText(basis, article > 0 ? [...new Set([19, article])].sort((a, b) => a - b) : [19]),
      ground: t(`documents.orderCopy.referral.ground.${ground}`, { article, item }),
    }),
    paragraphs: [t('documents.orderCopy.referral.reason', { reason: text(record.reason) })],
    closing: t('documents.orderCopy.referral.closing'),
  };
}

/** The orders of lot 4ج: «تبليغ المذكرة» (arts. 103 and 630), «منح أجل للتعقيب» (art. 6), «اعتبار القضية جاهزة» (art. 106). */
function exchangeBody(record: OrderRecord, signer: string, signerRole: string, basis: LegalBasis | null): Body {
  const names = texts(record.partyNames).join(t('documents.orderCopy.separator'));
  if (record.act === 'BRIEF_SERVICE') {
    const kind = BRIEF_KINDS.find((k) => k === text(record.kind)) ?? 'REPLY';
    const claims = (Array.isArray(record.claims) ? record.claims : []) as { category?: unknown; nature?: unknown; amountCents?: unknown }[];
    return {
      title: t('documents.title.order-copy.BRIEF_SERVICE'),
      intro: t(concludes(kind) ? 'documents.orderCopy.briefService.intro' : 'documents.orderCopy.briefService.introClaim', {
        judge: signer,
        role: signerRole,
        basis: basisText(basis, [103, 630]),
        kind: t(`briefs.kind.${kind}`),
        filer: text(record.filerName),
        day: formatMoroccoDate(new Date(text(record.filedAt))),
        addressees: names,
      }),
      paragraphs: [
        ...(text(record.textSha256) !== '' ? [t('documents.orderCopy.briefService.hash', { hash: text(record.textSha256) })] : []),
        // The claims it carries, served with it (lot 4ط).
        ...claims.map((c) =>
          t(c.amountCents === null ? 'documents.orderCopy.briefService.claimNoAmount' : 'documents.orderCopy.briefService.claim', {
            category: t(`case.claims.category.${text(c.category)}`),
            nature: t(`case.claims.nature.${text(c.nature)}`),
            ...(typeof c.amountCents === 'number' ? { amount: dirhamsText(BigInt(c.amountCents)) } : {}),
          }),
        ),
      ],
      closing: t('documents.orderCopy.briefService.closing'),
    };
  }
  if (record.act === 'REPLY_DEADLINE') {
    const days = typeof record.days === 'number' ? record.days : 0;
    return {
      title: t('documents.title.order-copy.REPLY_DEADLINE'),
      intro: t('documents.orderCopy.replyDeadline.intro', { judge: signer, role: signerRole, basis: basisText(basis, [6, 105]), addressees: names }),
      paragraphs: [],
      closing: t('documents.orderCopy.replyDeadline.closing', { days: daysText(days) }),
    };
  }
  const startsAt = new Date(text(record.hearingStartsAt));
  return {
    title: t('documents.title.order-copy.CASE_READY'),
    intro: t('documents.orderCopy.caseReady.intro', {
      judge: signer,
      role: signerRole,
      basis: basisText(basis, [106]),
      date: formatMoroccoDate(startsAt),
      time: formatMoroccoTime(startsAt),
      room: text(record.room),
    }),
    paragraphs: text(record.unservedReason) !== '' ? [t('documents.orderCopy.caseReady.unserved', { reason: text(record.unservedReason) })] : [],
    closing: t('documents.orderCopy.caseReady.closing'),
  };
}

/** The orders of lot 4د: a measure of investigation (arts. 105, 116 to 119 and 123), and what follows it. */
function investigationBody(record: OrderRecord, signer: string, signerRole: string, basis: LegalBasis | null): Body {
  const recorded = text(record.kind);
  const kind = t(`documents.orderCopy.investigation.kind.${['EXPERTISE', 'SITE_VISIT', 'INQUIRY', 'HANDWRITING'].includes(recorded) ? recorded : 'EXPERTISE'}`);
  const title = t(`documents.title.order-copy.${record.act}`);
  const common = { judge: signer, role: signerRole, kind };
  if (record.act !== 'INVESTIGATION_ORDER') {
    const [suffix, articles]: [string, readonly number[]] =
      record.act === 'INVESTIGATION_OTHER_PARTY' ? ['otherParty', [119]] : record.act === 'INVESTIGATION_ABANDONED' ? ['abandoned', [119]] : record.act === 'INVESTIGATION_WITHDRAWN' ? ['withdrawn', [118]] : ['held', [106, 117]];
    return {
      title,
      intro: t(`documents.orderCopy.investigation.${suffix}`, { ...common, basis: basisText(basis, articles), party: text(record.partyName), day: dayText(record.heldOn) }),
      paragraphs: text(record.reason) !== '' ? [t('documents.orderCopy.investigation.reason', { reason: text(record.reason) })] : [],
      closing: t(`documents.orderCopy.investigation.${suffix}Closing`),
    };
  }
  const expert: { fullName?: unknown } | null = record.expert ?? null;
  const points = (Array.isArray(record.points) ? record.points : []) as { number?: unknown; text?: unknown }[];
  const judged = record.source === 'PRELIMINARY_JUDGMENT';
  const amount = typeof record.amountCents === 'number' ? record.amountCents : null;
  const party = text(record.depositPartyName);
  return {
    title,
    intro: t(judged ? 'documents.orderCopy.investigation.judgedIntro' : 'documents.orderCopy.investigation.intro', { ...common, basis: basisText(basis, [105, 117]), day: dayText(record.judgmentDate) }),
    paragraphs: [
      ...(judged ? [t('documents.orderCopy.investigation.operative', { text: text(record.operative) })] : []),
      ...(text(record.requestedByName) !== '' ? [t('documents.orderCopy.investigation.requested', { party: text(record.requestedByName) })] : []),
      ...(expert ? [t('documents.orderCopy.investigation.expert', { expert: text(expert.fullName) })] : []),
      ...(record.byAgreement === true ? [t('documents.orderCopy.investigation.agreed')] : []),
      ...points.map((point) => t('documents.orderCopy.investigation.point', { number: typeof point.number === 'number' ? point.number : 0, text: text(point.text) })),
      amount !== null ? depositText({ amount: dirhamsText(amount), party }, record.depositDays, daysText) : t('documents.orderCopy.investigation.legalAid', { party }),
    ],
    closing: t('documents.orderCopy.investigation.closing'),
  };
}

/** A calendar day of a record (YYYY-MM-DD) as the documents write a date. */
const dayText = (value: unknown): string => (text(value) === '' ? '' : formatMoroccoDate(new Date(`${text(value)}T12:00:00Z`)));

/** The orders towards the expert and what he signs (lot 4هـ; arts. 119, 124 to 127 and 631). */
function expertBody(record: OrderRecord, signer: string, signerRole: string, basis: LegalBasis | null): Body {
  const T = 'documents.orderCopy.expert';
  const expertName = text(record.expertName);
  const judge = (articles: readonly number[]) => ({ judge: signer, role: signerRole, basis: basisText(basis, articles), expert: expertName });
  const own = (articles: readonly number[]) => ({ expert: signer, basis: basisText(basis, articles) });
  const title = t(`documents.title.order-copy.${record.act}`);
  const reason = text(record.reason) !== '' ? [t(`${T}.reason`, { reason: text(record.reason) })] : [];
  const at = (value: unknown) => {
    const instant = new Date(text(value));
    return { date: formatMoroccoDate(instant), time: formatMoroccoTime(instant) };
  };
  const files = (value: unknown) => (Array.isArray(value) ? value : []) as { title?: unknown; docType?: unknown; sha256?: unknown; kind?: unknown; textSha256?: unknown }[];
  switch (record.act) {
    case 'MISSION_TRANSMISSION': {
      const documents = files(record.documents).map((d, i) => t(`${T}.missionDocument`, { number: i + 1, title: text(d.title) !== '' ? text(d.title) : t(`case.docType.${text(d.docType)}`), hash: text(d.sha256) }));
      const briefs = files(record.briefs).map((b, i) => t(`${T}.missionBrief`, { number: documents.length + i + 1, kind: t(`briefs.kind.${text(b.kind)}`), hash: text(b.textSha256) }));
      const listed = [...documents, ...briefs];
      return { title, intro: t(`${T}.mission`, judge([124, 625])), paragraphs: listed.length > 0 ? listed : [t(`${T}.missionNoDocument`)], closing: t(`${T}.missionClosing`, { days: daysText(typeof record.days === 'number' ? record.days : 0) }) };
    }
    case 'EXPERT_SHORT_NOTICE':
      return { title, intro: t(`${T}.shortNotice`, judge([127])), paragraphs: reason, closing: t(`${T}.shortNoticeClosing`) };
    case 'EXPERT_ACCEPTANCE':
      return { title, intro: t(`${T}.acceptance`, own([126])), paragraphs: [], closing: t(`${T}.acceptanceClosing`) };
    case 'EXPERT_DECLINE':
      return { title, intro: t(`${T}.decline`, own([125, 126])), paragraphs: reason, closing: t(`${T}.declineClosing`) };
    case 'EXPERT_FEE_RAISE':
      return { title, intro: t(`${T}.feeRaise`, { ...own([119]), amount: dirhamsText(typeof record.amountCents === 'number' ? record.amountCents : 0) }), paragraphs: reason, closing: t(`${T}.feeRaiseClosing`) };
    case 'EXPERT_SUMMONS':
      return {
        title,
        intro: t(`${T}.summons`, { ...own([83, 127]), ...at(record.meetingAt), place: text(record.place), addressees: texts(record.partyNames).join(t('documents.orderCopy.separator')) }),
        paragraphs: [t(`${T}.summonsAssist`), ...(record.shortNotice === true ? [t(`${T}.summonsShort`)] : [])],
        closing: t(`${T}.summonsClosing`),
      };
    case 'EXPERT_MINUTES': {
      const attended = texts(record.attendedNames);
      const counsel = texts(record.attendedCounselNames);
      const minutes: { sha256?: unknown } | null = record.minutes ?? null;
      return {
        title,
        intro: t(`${T}.minutes`, { ...own([127]), ...at(record.meetingAt), place: text(record.place) }),
        paragraphs: [
          attended.length > 0 ? t(`${T}.minutesAttended`, { names: attended.join(t('documents.orderCopy.separator')) }) : t(`${T}.minutesNobody`),
          ...(counsel.length > 0 ? [t(`${T}.minutesCounsel`, { names: counsel.join(t('documents.orderCopy.separator')) })] : []),
          t(`${T}.conciliation.${record.conciliation === 'RECONCILED' ? 'RECONCILED' : 'NOT_RECONCILED'}`),
        ],
        closing: t(`${T}.minutesClosing`, { hash: text(minutes?.sha256) }),
      };
    }
    default: {
      const file: { sha256?: unknown } | null = record.document ?? null;
      return {
        title,
        intro: t(record.act === 'EXPERT_SUPPLEMENT' ? `${T}.supplement` : `${T}.report`, { ...own(record.act === 'EXPERT_SUPPLEMENT' ? [128, 631] : [124, 631]), ...at(record.at) }),
        paragraphs: [
          ...(text(record.textSha256) !== '' ? [t(`${T}.reportText`, { count: typeof record.paragraphs === 'number' ? record.paragraphs : 0, hash: text(record.textSha256) })] : []),
          ...(file ? [t(`${T}.reportFile`, { hash: text(file.sha256) })] : []),
          ...files(record.minutes).map((m) => t(`${T}.reportMinutes`, { hash: text(m.sha256) })),
          ...files(record.annexes).map((a) => t(`${T}.reportAnnex`, { title: text(a.title), hash: text(a.sha256) })),
          ...(record.late === true ? [t(`${T}.reportLate`)] : []),
        ],
        closing: t(`${T}.reportClosing`),
      };
    }
  }
}

const isExpertAct = (act: OrderAct): boolean => (EXPERT_ACTS as readonly string[]).includes(act);
/** The type of the document an act is signed on, and of its printed copy: a judge's, an expert's or a party's, or the minutes of a hearing. */
const docTypeOf = (act: OrderAct): 'ORDER' | 'EXPERT_RECORD' | 'PARTY_REQUEST' | typeof MINUTES_DOCUMENT => (isMinutesAct(act) ? MINUTES_DOCUMENT : isExpertAct(act) ? 'EXPERT_RECORD' : (PARTY_ACTS as readonly string[]).includes(act) ? 'PARTY_REQUEST' : 'ORDER');
/** What the signer declares or asks, not a judge's order, or the minutes two sign: its copy says so. */
const copyWords = (act: OrderAct): string => (isMinutesAct(act) ? 'documents.minutesCopy' : docTypeOf(act) === 'ORDER' ? 'documents.orderCopy' : 'documents.recordCopy');

const INVESTIGATION_ACTS: ReadonlySet<string> = new Set(RAPPORTEUR_ACTS.filter((act) => act.startsWith('INVESTIGATION_')));

async function bodyOf(record: OrderRecord, signer: string, signerRole: string, basis: LegalBasis | null, kind: CaseKind, addressee: string | null = null): Promise<Body> {
  if (isMinutesAct(record.act)) return minutesBody(record, dirhamsText);
  if (isExpertiseIncident(record.act)) return expertiseIncidentBody(record, { signer, role: signerRole, basis: (articles) => basisText(basis, articles), days: daysText, sum: dirhamsText });
  if (record.act === 'WRITTEN_ORDER') return writtenOrderBody(record, { signer, role: signerRole, basis: basisText(basis, [105]) });
  if (isPreparationAct(record.act)) return preparationBody(record, { signer, role: signerRole, basis: (articles) => basisText(basis, articles), days: daysText, sum: dirhamsText });
  if (isProsecutionAct(record.act)) return prosecutionBody(record, { signer, role: signerRole, basis: (articles) => basisText(basis, articles), days: daysText });
  if (isExpertAct(record.act) || record.act === 'MISSION_TRANSMISSION' || record.act === 'EXPERT_SHORT_NOTICE') return expertBody(record, signer, signerRole, basis);
  if (INVESTIGATION_ACTS.has(record.act)) return investigationBody(record, signer, signerRole, basis);
  if (record.act === 'BRIEF_SERVICE' || record.act === 'REPLY_DEADLINE' || record.act === 'CASE_READY') return exchangeBody(record, signer, signerRole, basis);
  if (record.act === 'SUMMONS' || record.act === 'SUMMONS_REISSUE' || record.act === 'SERVICE_CHANNEL') return summonsBody(record, signer, signerRole, basis);
  if (record.act === 'PROSECUTION_REFERRAL') return referralBody(record, signer, signerRole, basis);
  if (record.act === 'CURE_DEFECTS') {
    const days = typeof record.days === 'number' ? record.days : 0;
    // The service copy names its addressee alone (L4D-S2): never the others, nor their channels.
    const names = addressee !== null ? [addressee] : texts(record.partyNames);
    const terms = cureOrderTerms(record, kind, basis);
    const basisLine = basisText(terms.basis, []);
    // One addressee or several, in words that agree with them (art. 77: «كل طرف أو وكيله أو محاميه»).
    return {
      title: t(addressee !== null ? 'documents.title.cure-defects-copy' : 'documents.title.order-copy.CURE_DEFECTS'),
      intro: t(names.length > 1 ? 'documents.orderCopy.cure.introMany' : 'documents.orderCopy.cure.intro', {
        judge: signer,
        role: signerRole,
        basis: terms.provisional ? t('documents.orderCopy.cure.provisionalBasis', { basis: basisLine, mark: t('common.provisionalValue') }) : basisLine,
        addressees: names.join(t('documents.orderCopy.separator')),
      }),
      paragraphs: [text(record.text)],
      // The penalty only where the law attaches it to a ground chosen (review of the grounds, C-1).
      closing: t(terms.penalty ? 'documents.orderCopy.cure.limit' : 'documents.orderCopy.cure.limitNoPenalty', { days: daysText(days) }),
    };
  }
  const judge = await userName(text(record.assignedUserId) || null);
  const lines = [
    record.act === 'CONFIRM'
      ? t('documents.orderCopy.assignment.CONFIRM', { judge, version: text(record.ruleVersion) })
      : record.act === 'OTHER'
        ? t('documents.orderCopy.assignment.OTHER', { judge, proposed: (await userName(text(record.proposedUserId) || null)) || t('documents.orderCopy.assignment.noProposal'), version: text(record.ruleVersion) })
        : t('documents.orderCopy.assignment.CHANGE', { judge, previous: await userName(text(record.previousUserId) || null) }),
  ];
  if (text(record.reason) !== '') lines.push(t('documents.orderCopy.assignment.reason', { reason: text(record.reason) }));
  if (text(record.delegationId) !== '') lines.push(t('documents.orderCopy.assignment.delegation'));
  return {
    title: t(`documents.title.order-copy.${record.act}`),
    intro: t('documents.orderCopy.assignment.intro', { actor: signer, role: signerRole, basis: basisText(basis, [628]) }),
    paragraphs: lines,
    closing: t('documents.orderCopy.assignment.closing'),
  };
}

type SignedOrder = {
  readonly doc: {
    readonly id: string;
    readonly caseFileId: string;
    readonly sha256: string;
    readonly visibility: DocumentVisibility;
    readonly addresseePartyId: string | null;
    readonly depositedAt: Date;
    readonly caseFile: { readonly number: number; readonly code: number; readonly year: number; readonly nationalRef: string; readonly kind: CaseKind; readonly court: { readonly name: string; readonly degree: CourtDegree } };
  };
  readonly record: OrderRecord;
  readonly simulated: boolean;
  readonly signers: readonly { readonly name: string; readonly role: string; readonly when: string; readonly stamp: string }[];
};

/** The signed order `documentId` as it is printed: its record intact and signed by the rapporteur, or null. */
async function signedOrder(documentId: string): Promise<SignedOrder | null> {
  const db = getDb();
  const doc = await db.document.findUnique({
    where: { id: documentId },
    select: {
      id: true,
      caseFileId: true,
      docType: true,
      sha256: true,
      storageKey: true,
      visibility: true,
      addresseePartyId: true,
      depositedAt: true,
      caseFile: { select: { number: true, code: true, year: true, nationalRef: true, kind: true, court: { select: { name: true, degree: true } } } },
      circles: {
        where: { status: 'COMPLETED', purpose: { in: ['RAPPORTEUR_ORDER', EXPERT_SIGNATURE, PARTY_SIGNATURE, MINUTES_PURPOSE] } },
        orderBy: { openedAt: 'asc' },
        select: { documentSha256: true, signatures: { orderBy: { position: 'asc' }, select: { signerUserId: true, signerRole: true, signedAt: true, provider: true } } },
      },
    },
  });
  if (doc?.docType !== 'ORDER' && doc?.docType !== 'EXPERT_RECORD' && doc?.docType !== 'PARTY_REQUEST' && doc?.docType !== MINUTES_DOCUMENT) return null;
  const circle = doc.circles.find((c) => c.documentSha256 === doc.sha256 && c.signatures.length > 0);
  const stored = await documentStore().get(doc.storageKey);
  const parsed = stored && sha256Hex(stored) === doc.sha256 ? parseRecord(stored) : null;
  // A sound record of an act this version does not know was signed by a later one, while a release runs: the job fails and is
  // tried again, never done without its copy (review of lot 4ز, R4G-9).
  if (stored && circle && sha256Hex(stored) === doc.sha256 && !parsed) throw new Error('order-print: a signed order of an act this version does not know');
  // What an expert signs is his alone, and an order a judge's: the act and the type of its document agree (lot 4هـ).
  const record = parsed && docTypeOf(parsed.act) === doc.docType ? parsed : null;
  if (!circle || !record) {
    // Nothing to print: an order unsigned, or a record that is not the one signed.
    log.warn('order copy not printed', { documentId, signed: Boolean(circle), intact: Boolean(record) });
    return null;
  }
  const degree = doc.caseFile.court.degree;
  const signers = await Promise.all(
    circle.signatures.map(async (s) => ({
      name: await userName(s.signerUserId),
      role: t(roleLabelKey(s.signerRole as RoleCode, degree)),
      when: t('documents.signedAt', { date: formatMoroccoDate(s.signedAt), time: formatMoroccoTime(s.signedAt) }),
      stamp: t(s.provider === 'SIMULATED' ? 'signature.stamp.simulated' : 'signature.stamp.qualified'),
    })),
  );
  return { doc, record, simulated: circle.signatures.some((s) => s.provider === 'SIMULATED'), signers };
}

/** The PDF of a signed order, or of the service copy of a warning for its addressee; null when its last attempt failed (recorded). */
async function orderCopyBytes(order: SignedOrder, legalBasis: LegalBasis | null, context: PrintContext, addressee: string | null): Promise<{ bytes: Uint8Array; title: string } | null> {
  const { doc, record, signers } = order;
  const file = doc.caseFile;
  const first = signers[0] ?? { name: '', role: '', when: '', stamp: '' };
  const body = await bodyOf(record, first.name, first.role, legalBasis, file.kind, addressee);
  const generate: GenerateInput = {
    template: 'order-copy',
    header: {
      logoSlot: t('documents.logoSlot'),
      headerLines: [file.court.name],
      title: body.title,
      caseNumberLabel: t('documents.caseNumber'),
      caseNumber: `${String(file.number)}/${String(file.code)}/${String(file.year)}`,
      nationalRefLabel: t('documents.nationalRef'),
      nationalRef: file.nationalRef,
      dateLabel: t('documents.date'),
      date: formatMoroccoDate(doc.depositedAt),
    },
    data: {
      intro: body.intro,
      paragraphs: body.paragraphs.map((p) => ({ text: p })),
      rows: signers.flatMap((s) => [
        { label: t('documents.signatureCertificate.signer'), value: s.name },
        { label: t('documents.signatureCertificate.role'), value: s.role },
        { label: t('documents.signatureCertificate.signedAt'), value: s.when },
        { label: t('documents.signatureCertificate.kind'), value: s.stamp },
      ]),
      hashLabel: t(`${copyWords(record.act)}.hash`),
      hash: doc.sha256,
      closing: `${body.closing} ${t(addressee !== null ? 'documents.cureCopy.attests' : `${copyWords(record.act)}.attests`)}`,
    },
    signatures: signers.map((s) => ({ role: s.role, name: s.name, stamp: s.stamp, when: s.when, pendingText: '' })),
    environmentLine: t('documents.environmentLine'),
    pageLabel: t('documents.pageLabel'),
  };
  try {
    return { bytes: await generatePdf(generate, context.signal), title: body.title };
  } catch (error) {
    // A failure is tried again within the job's attempts; only the last is recorded (review P2-A-05).
    if (error instanceof DocumentGenerationError && context.lastAttempt) {
      await appendStandaloneEvent({ action: 'document.generation.failed', details: { template: 'order-copy', errorClass: error.stage }, caseFileId: doc.caseFileId });
      return null;
    }
    throw error;
  }
}

const COPY_TYPES = ['ORDER_COPY', 'EXPERT_RECORD_COPY', 'PARTY_REQUEST_COPY', `${MINUTES_DOCUMENT}_COPY`] as const;

/** Prints the copy of the signed order `documentId`, once. */
export async function printOrderCopy(documentId: string, context: PrintContext = { lastAttempt: true }, legalBasis: LegalBasis | null = null): Promise<void> {
  const db = getDb();
  if (await db.document.findFirst({ where: { attestsDocumentId: documentId, docType: { in: [...COPY_TYPES] } }, select: { id: true } })) return;
  const order = await signedOrder(documentId);
  if (!order) return;
  const { doc } = order;
  const printed = await orderCopyBytes(order, legalBasis, context, null);
  if (!printed) return;
  const { bytes } = printed;
  const id = randomUUID();
  const key = `cases/${doc.caseFileId}/${id}`;
  const digest = sha256Hex(bytes);
  await documentStore().put(key, bytes, 'application/pdf');
  await eventTransaction(async (tx) => {
    // The order is locked: one copy, whatever runs at the same time.
    await tx.$queryRaw`SELECT id FROM "Document" WHERE id = ${doc.id}::uuid FOR UPDATE`;
    if (await tx.document.findFirst({ where: { attestsDocumentId: doc.id, docType: { in: [...COPY_TYPES] } }, select: { id: true } })) return;
    await createCaseDocument(
      tx,
      {
        id,
        caseFileId: doc.caseFileId,
        storageKey: key,
        sha256: digest,
        byteSize: bytes.byteLength,
        mediaType: 'application/pdf',
        docType: `${docTypeOf(order.record.act)}_COPY`,
        title: printed.title,
        declaredNature: null,
        channel: 'ELECTRONIC',
        depositedByUserId: null,
        depositedByPartyId: null,
        depositedAt: clock.now(),
        generated: true,
        simulated: order.simulated,
        visibility: doc.visibility,
        addresseePartyId: doc.addresseePartyId,
        attestsDocumentId: doc.id,
      },
      { legalBasis },
    );
    await appendEvent(tx, { action: 'case.order.printed', details: { caseFileId: doc.caseFileId, documentId: id, attestsDocumentId: doc.id }, caseFileId: doc.caseFileId, legalBasis });
  });
}

/**
 * Prints, once, the service copy of a warning for the addressee of one of its envelopes (L4D-S2; lot 5د): the text
 * of the warning, its limit and the addressee's name, without the other addressees, their channels or the judge's
 * identifiers; the addressee's and the court's (ADDRESSEE), linked to the order it copies. The order stays the
 * court's. Only for an envelope that left «جاهز».
 */
export async function printCureDefectsCopy(envelopeId: string, context: PrintContext = { lastAttempt: true }, legalBasis: LegalBasis | null = null): Promise<void> {
  const db = getDb();
  const envelope = await db.envelope.findUnique({
    where: { id: envelopeId },
    select: { id: true, caseFileId: true, partyId: true, purpose: true, status: true, documentId: true, party: { select: { displayName: true } } },
  });
  if (envelope?.purpose !== 'CURE_DEFECTS' || !envelope.documentId || envelope.status === 'READY' || envelope.status === 'SUPERSEDED') return;
  const orderId = envelope.documentId;
  const existing = { attestsDocumentId: orderId, docType: 'CURE_DEFECTS_COPY', addresseePartyId: envelope.partyId };
  if (await db.document.findFirst({ where: existing, select: { id: true } })) return;
  const order = await signedOrder(orderId);
  if (order?.record.act !== 'CURE_DEFECTS' || order.doc.caseFileId !== envelope.caseFileId) return;
  const printed = await orderCopyBytes(order, legalBasis, context, envelope.party.displayName);
  if (!printed) return;
  const { bytes } = printed;
  const id = randomUUID();
  const key = `cases/${envelope.caseFileId}/${id}`;
  await documentStore().put(key, bytes, 'application/pdf');
  await eventTransaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Envelope" WHERE id = ${envelope.id}::uuid FOR UPDATE`;
    if (await tx.document.findFirst({ where: existing, select: { id: true } })) return;
    await createCaseDocument(
      tx,
      {
        id,
        caseFileId: envelope.caseFileId,
        storageKey: key,
        sha256: sha256Hex(bytes),
        byteSize: bytes.byteLength,
        mediaType: 'application/pdf',
        docType: 'CURE_DEFECTS_COPY',
        title: printed.title,
        declaredNature: null,
        channel: 'ELECTRONIC',
        depositedByUserId: null,
        depositedByPartyId: null,
        depositedAt: clock.now(),
        generated: true,
        simulated: order.simulated,
        visibility: 'ADDRESSEE',
        attestsDocumentId: orderId,
        addresseePartyId: envelope.partyId,
      },
      { legalBasis },
    );
    await appendEvent(tx, {
      action: 'case.cure-defects.copy-printed',
      details: { caseFileId: envelope.caseFileId, documentId: id, attestsDocumentId: orderId, envelopeId: envelope.id, partyId: envelope.partyId },
      caseFileId: envelope.caseFileId,
      legalBasis,
    });
  });
}
