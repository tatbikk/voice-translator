import 'server-only';
import { briefsOf, type BriefView } from '../briefs/view';
import {
  DEADLINE_CODES,
  isEventAction,
  PROCEDURE_ACTIONS,
  documentVisible,
  presentationVisible,
  standsFor,
  envelopeVisible,
  holdsRelation,
  onCourtSide,
  readsRegistryNotes,
  caseTabsFor,
  partyFieldsFor,
  type CaseTab,
  storedFeeUncertain,
  type CaseSnapshot,
  type IndicativeDeadline,
  type TimeLimitRuleSet,
  type UserSubject,
} from '@mahkama/core';

/** The limits some act opens on the service of its order (opensOnService), never from the act itself. */
const OPENED_ON_SERVICE: ReadonlySet<string> = new Set(PROCEDURE_ACTIONS.flatMap((a) => a.opensOnService));
import { clock } from '../clock';
import { getDb } from '../db';
import { hearingResultsOf, type HearingResult } from '../hearings/results';
import { explanationOf, type LimitExplanation } from '../deadlines/explain';
import { indicativeOf } from './indicative';
import { PREPARATION_PURPOSES } from './deposit';
import { OF_ONE_PARTY } from './limits-read';
import type { Page } from '../lists/paging';
import { emptyPage, PAGE_SIZE } from '../lists/paging';
import { notificationPage, type NotificationView } from '../notifications/service';
import { paidAmountUncertain } from '../payments/uncertainty';
import { pleaKnownTo } from '../prosecution/view';
import { timeLimitRulesById } from '../rules/store';

// What the nine tabs of the case page show (interface book, «العناصر
// المشتركة»), read-only, already filtered for the subject: a document or a
// decision the subject may not see is not loaded at all. The timeline is a view
// of the event log, never a second record (prompt, rule 4).


/** A time limit as the tab «الآجال» and «تقويم الآجال» show it. */
export interface LimitView {
  readonly id: string;
  readonly ruleCode: string;
  readonly party: string | null;
  readonly startsAt: Date;
  readonly endsAt: Date;
  readonly lastDay: string;
  readonly status: string;
  readonly uncertain: boolean;
  readonly articles: readonly number[];
  /** the event it runs from and what its lapse entails (i18n suffixes, P1-A-16) */
  readonly startsFrom: string | null;
  readonly effectOnExpiry: string | null;
  /** its date relied on something unsettled: the counter says the court decides */
  readonly courtDecides: boolean;
  /** how it was counted, from the steps kept with it (lot 4ك) */
  readonly explanation: LimitExplanation;
}

/** A stored limit with the table it was computed with, not the one in force today (review IR-27). */
export function limitView(
  t: { readonly id: string; readonly ruleCode: string; readonly startsAt: Date; readonly endsAt: Date; readonly lastDay: string; readonly status: string; readonly electronic: boolean; readonly computation: unknown },
  party: string | null,
  table: TimeLimitRuleSet | null,
): LimitView {
  const rule = table?.rules.find((r) => r.code === t.ruleCode);
  const uncertain = computationUncertain(t.computation);
  return {
    id: t.id,
    ruleCode: t.ruleCode,
    party,
    startsAt: t.startsAt,
    endsAt: t.endsAt,
    lastDay: t.lastDay,
    status: t.status,
    uncertain,
    // The basis it was computed with, stored with it; else the rule of its stored version (IR-27).
    articles: storedArticles(t.computation) ?? rule?.articles ?? [],
    // A limit an act opens on the service of its order runs from that service, whatever its table says (F4-09, lot 4د).
    startsFrom: OPENED_ON_SERVICE.has(t.ruleCode) ? 'service' : (rule?.startsFrom ?? null),
    effectOnExpiry: rule?.effectOnExpiry ?? null,
    // An unsettled date: the court decides (open question 1, P1-A-16).
    courtDecides: uncertain,
    explanation: explanationOf(t.computation, t.electronic),
  };
}

export interface CaseHeader {
  readonly id: string;
  readonly nationalRef: string;
  readonly number: { number: number; code: number; year: number };
  readonly courtName: string;
  readonly courtDegree: 'FIRST_INSTANCE' | 'APPEAL';
  readonly panelName: string | null;
  readonly kind: 'FIRST_INSTANCE' | 'APPEAL' | 'ENFORCEMENT';
  readonly caseType: string | null;
  readonly subject: string | null;
  readonly status: string;
  readonly nextHearing: Date | null;
  readonly rapporteurName: string | null;
  /** the indicative deadline (decision 109), to the court's side only (lot 4b) */
  readonly indicative: IndicativeDeadline | null;
}

export interface CaseView {
  readonly header: CaseHeader;
  /** «نتائج الجلسات»: what each hearing decided, whatever the tabs of the reader (art. 630; lot 5ب) */
  readonly hearings: readonly HearingResult[];
  /** the tabs the subject sees, from the table of the core (decision 93); the others are left empty */
  readonly tabs: readonly CaseTab[];
  /** the first page of the viewer's own notifications about this file, the newest first, with their number (the conception, line 164) */
  readonly notifications: Page<NotificationView>;
  readonly timeline: readonly { seq: string; action: string; detailAction: string | null; occurredAt: Date; actorRole: string | null; articles: readonly number[]; referrals: number | null }[];
  readonly documents: readonly {
    id: string;
    docType: string;
    title: string | null;
    declaredNature: string | null;
    channel: string;
    depositor: string | null;
    depositedAt: Date;
    generated: boolean;
    simulated: boolean;
    withdrawn: boolean;
    signatures: number;
    /** a signature of the simulated provider: the document carries the visible stamp «توقيع تجريبي» (audit G046) */
    simulatedSignature: boolean;
    /** the document this one attests («شهادة توقيع», decision 72): listed right after it */
    attestsDocumentId: string | null;
  }[];
  readonly parties: readonly {
    id: string;
    side: string;
    personKind: string;
    displayName: string;
    /** the party's «صفة» (art. 77), as the case card stated it: shown with the party, as its name (independent review IR-08) */
    quality: string | null;
    legalForm: string | null;
    legalRepresentative: string | null;
    /** trade register or identity number: to the court and to counsel only (review P1-S-14) */
    idNumber: string | null;
    counsel: readonly string[];
    /** the open representations, with their ids: only for the court's side, who ends them (lot 4ب); never to a party or its counsel */
    representations: readonly { id: string; lawyer: string }[];
    addresses: readonly { kind: string; value: string; source: string }[];
    eServiceAcceptedAt: Date | null;
    /** the party is deemed served on the tenth day after a refusal (art. 85) */
    deemedServed: boolean;
  }[];
  /** the notes of the registry office to the judge (core procedure/notes.ts): never shown to a party or its counsel */
  readonly notes: readonly { id: string; reason: string; text: string; createdAt: Date; authorRole: string }[];
  /** each claim with the plaintiffs who make it (decision 92); a claim registered before, with the one it named */
  readonly claims: readonly { id: string; category: string; nature: string; amountCents: bigint | null; parties: readonly string[] }[];
  readonly services: readonly {
    id: string;
    party: string;
    purpose: string;
    channel: string;
    status: string;
    dispatchedAt: Date | null;
    servedAt: Date | null;
    deemedServedAt: Date | null;
    proof: 'CERTIFICATE' | 'RECEIPT_NOTICE' | null;
    /** the receipt notice is in an account that is not a lawyer's: «قيمة مؤقتة غير مؤكدة» (open question 2) */
    receiptProvisional: boolean;
  }[];
  readonly deadlines: readonly LimitView[];
  readonly payments: {
    readonly fees: readonly { id: string; filing: string; totalCents: bigint; assessedAt: Date; uncertain: boolean }[];
    /** `uncertain`: the amount rests on something the fee table marked uncertain (independent review IR-26) */
    readonly payments: readonly { id: string; purpose: string; amountCents: bigint; status: string; operationRef: string; paidAt: Date; uncertain: boolean }[];
    /** `uncertain`: an entry of a court fee carries the mark of the payment it records */
    readonly treasury: readonly { id: string; direction: string; purpose: string; amountCents: bigint; at: Date; uncertain: boolean }[];
  };
  readonly decisions: readonly { id: string; kind: string; subjectCode: string; issuedAt: Date; pronouncedAt: Date | null; final: boolean }[];
  /** the briefs the viewer reads (lot 4ب): until served, the court and the side that filed them (core briefVisible, س74) */
  readonly briefs: readonly BriefView[];
  /**
   * the powers filed by «الإدلاء بالنيابة» with their text (decision 100; review R4B-3): to the court's side, who ends a
   * representation, and to whoever stands for the party represented; never to the other parties nor the prosecution
   */
  readonly appearances: readonly { representationId: string; partyId: string; lawyer: string; filedAt: Date; powerText: string; ended: boolean }[];
}

export async function caseView(caseFileId: string, subject: UserSubject, snapshot: CaseSnapshot): Promise<CaseView | null> {
  const db = getDb();
  // The envelopes a ready one is hidden from are not loaded at all: the query follows the core's
  // envelopeVisible, and the filter below still applies it (review of lot 4d, C-5).
  const seesReady = envelopeVisible(subject, snapshot, 'READY');
  const file = await db.caseFile.findUnique({
    where: { id: caseFileId },
    include: {
      court: { select: { name: true, degree: true } },
      panel: { select: { name: true } },
      rapporteur: { select: { fullName: true } },
      nextHearing: { select: { startsAt: true } },
      parties: {
        orderBy: { position: 'asc' },
        include: {
          addresses: { where: { supersededAt: null }, orderBy: { validFrom: 'asc' } },
          representations: { where: { endedAt: null }, include: { lawyer: { select: { fullName: true } } } },
        },
      },
      claims: { orderBy: { filedAt: 'asc' }, include: { claimants: { select: { partyId: true } } } },
      documents: { orderBy: { depositedAt: 'asc' }, include: { circles: { include: { signatures: { select: { provider: true } } } } } },
      envelopes: { where: seesReady ? {} : { status: { notIn: ['READY', 'SUPERSEDED'] } }, orderBy: { createdAt: 'asc' }, include: { certificate: { select: { id: true } }, receipt: { select: { id: true, provisional: true } } } },
      timeLimits: { orderBy: { endsAt: 'asc' } },
      fees: { orderBy: { assessedAt: 'asc' } },
      payments: { orderBy: { paidAt: 'asc' }, include: { intent: { select: { breakdown: true } } } },
      treasury: { orderBy: { at: 'asc' } },
      decisions: { orderBy: { issuedAt: 'asc' } },
      notes: { orderBy: { createdAt: 'asc' } },
    },
  });
  if (!file) return null;
  const partyName = new Map(file.parties.map((p) => [p.id, p.displayName]));
  const panelSide = holdsRelation(subject, snapshot, 'PANEL') || holdsRelation(subject, snapshot, 'RAPPORTEUR');
  const courtSide = onCourtSide(subject, snapshot);
  // Identity numbers and electronic contacts of the parties, as the table of the core gives them
  // (review P1-S-14, IR-54, decision 93): every party's to the court's side and counsel; to a
  // litigant, those of the party it is; to an administration, those of the party that is its organization.
  const restricted = (p: { litigantUserId: string | null; organizationId: string | null }) => partyFieldsFor(subject, p);
  const tabs = caseTabsFor(subject);
  const notesVisible = (n: { addressedToUserId: string | null }) => readsRegistryNotes(subject, snapshot, n.addressedToUserId);
  // A note of the registry is the court's: its very existence stays off the timeline of whoever may not read it.
  const notesKnown = readsRegistryNotes(subject, snapshot, null) || file.notes.some((n) => notesVisible(n));

  const events = await db.event.findMany({
    where: { caseFileId, outcome: 'DONE' },
    orderBy: { seq: 'asc' },
    select: { seq: true, action: true, occurredAt: true, actorRole: true, legalBasis: true, details: true },
  });

  // Each limit with the table it was computed with, not the one in force today (review IR-27).
  const tables = new Map<string, TimeLimitRuleSet | null>();
  for (const t of file.timeLimits) if (!tables.has(t.ruleSetId)) tables.set(t.ruleSetId, await timeLimitRulesById(t.ruleSetId));
  // The timeline shows only what the viewer may know (review P1-S-01): nothing
  // about a document hidden from them, and nothing of the deliberation outside the panel.
  const visible = file.documents.filter((d) => documentVisible(subject, snapshot, d.visibility, d.id, d.depositedByUserId, d.addresseePartyId, d.depositedByPartyId));
  const visibleDocumentIds = new Set(visible.map((d) => d.id));
  // The briefs the viewer reads (lot 4ب, س74): a brief he may not read stays off his timeline too.
  const briefs = await briefsOf(subject, snapshot);
  const appearances = (
    await db.counselAppearance.findMany({
      where: { caseFileId },
      orderBy: { filedAt: 'asc' },
      select: { representationId: true, partyId: true, filedAt: true, powerText: true, representation: { select: { endedAt: true, lawyer: { select: { fullName: true } } } } },
    })
  )
    .filter((a) => courtSide || standsFor(subject, snapshot, a.partyId))
    .map((a) => ({ representationId: a.representationId, partyId: a.partyId, lawyer: a.representation.lawyer.fullName, filedAt: a.filedAt, powerText: a.powerText, ended: a.representation.endedAt !== null }));
  const visibleBriefIds = new Set(briefs.map((b) => b.id));
  // The warnings whose envelope to a party the viewer stands for left «جاهز» (C-8; lot 5د): its addressee reads the
  // act in the timeline, not its order, which stays the court's.
  const addressedOrderIds = courtSide
    ? new Set<string>()
    : new Set(
        (
          await getDb().envelope.findMany({
            where: { caseFileId, purpose: 'CURE_DEFECTS', status: { notIn: ['READY', 'SUPERSEDED'] }, documentId: { not: null } },
            select: { partyId: true, documentId: true },
          })
        )
          .filter((e) => standsFor(subject, snapshot, e.partyId))
          .map((e) => e.documentId as string),
      );

  // The viewer's own notifications about this file (the conception, line 164): never another user's.
  const notifications = tabs.includes('notifications') ? await notificationPage(subject.userId, 1, caseFileId) : emptyPage<NotificationView>(PAGE_SIZE.notifications);

  const seesPresentation = presentationVisible(subject, snapshot);
  const knowsPlea = await pleaKnownTo(subject, snapshot);
  const visibleLimits = file.timeLimits.filter(
    (t) => courtSide || (t.ruleCode === 'PROSECUTION_REVIEW' ? seesPresentation : t.ruleCode === 'INCOMPETENCE_RULING' ? knowsPlea : exchangeLimitVisible(t, (partyId) => standsFor(subject, snapshot, partyId))),
  );
  // An order of the preparation, its service and what paid it: the court's and its party's (lot 4ح, R4H-2).
  const ofParty = (partyId: string | null) => courtSide || (partyId !== null && standsFor(subject, snapshot, partyId));
  const ofBrief = (row: { readonly briefId: string | null }) => row.briefId === null || visibleBriefIds.has(row.briefId);
  const paidFor = (entry: { readonly paymentId: string | null }) => file.payments.filter((p) => p.id === entry.paymentId);
  const visibleLimitIds = new Set(visibleLimits.map((t) => t.id));
  // The service of such an order is as the order (F4-24): its events name its envelope alone.
  const hiddenEnvelopeIds = new Set(file.envelopes.filter((e) => PREPARATION_PURPOSES.has(e.purpose) && !ofParty(e.partyId)).map((e) => e.id));
  return onlyTabs(tabs, {
    hearings: await hearingResultsOf(subject, snapshot),
    notifications,
    header: {
      id: file.id,
      nationalRef: file.nationalRef,
      number: { number: file.number, code: file.code, year: file.year },
      courtName: file.court.name,
      courtDegree: file.court.degree,
      panelName: file.panel?.name ?? null,
      kind: file.kind,
      caseType: file.caseType,
      subject: file.subject,
      status: file.status,
      nextHearing: file.nextHearing?.startsAt ?? null,
      rapporteurName: file.rapporteur?.fullName ?? null,
      indicative: courtSide ? await indicativeOf(file, clock.now()) : null,
    },
    timeline: events
      .filter((e) => timelineVisible(e.action, e.details, visibleDocumentIds, panelSide, courtSide, addressedOrderIds, visibleBriefIds, visibleLimitIds, hiddenEnvelopeIds))
      .filter((e) => e.action !== 'case.note.added' || notesKnown)
      .map((e) => ({
      seq: e.seq.toString(),
      action: e.action,
      detailAction: typeof (e.details as { action?: unknown }).action === 'string' ? ((e.details as { action: string }).action) : null,
      occurredAt: e.occurredAt,
      actorRole: e.actorRole,
      articles: isLawBasis(e.legalBasis) ? e.legalBasis.articles : [],
      // How many referrals the review found: «ولم يجد موجبا للإحالة» when none (study, «المرحلة الثانية»).
      referrals: e.action === 'case.referrals.reviewed' && typeof (e.details as { referrals?: unknown }).referrals === 'number' ? (e.details as { referrals: number }).referrals : null,
    })),
    documents: withAttestations(visible).map((d) => ({
      id: d.id,
      docType: d.docType,
      title: d.title,
      declaredNature: d.declaredNature,
      channel: d.channel,
      depositor: d.depositedByPartyId ? (partyName.get(d.depositedByPartyId) ?? null) : null,
      depositedAt: d.depositedAt,
      generated: d.generated,
      simulated: d.simulated,
      withdrawn: d.withdrawnAt !== null,
      signatures: d.circles.reduce((n, c) => n + c.signatures.length, 0),
      simulatedSignature: d.circles.some((c) => c.signatures.some((s) => s.provider === 'SIMULATED')),
      attestsDocumentId: d.attestsDocumentId,
    })),
    parties: file.parties.map((p) => ({
      id: p.id,
      side: p.side,
      personKind: p.personKind,
      displayName: p.displayName,
      // Whoever sees the party reads its quality (decision 69, «رابعا», chosen by the owner on 27
      // November 2026); the contacts keep their rules.
      quality: p.quality,
      legalForm: p.legalForm,
      legalRepresentative: p.legalRepresentative,
      idNumber: restricted(p).includes('ID_NUMBER') ? p.idNumber : null,
      counsel: p.representations.map((r) => r.lawyer.fullName),
      representations: courtSide ? p.representations.map((r) => ({ id: r.id, lawyer: r.lawyer.fullName })) : [],
      addresses: p.addresses
        .filter((a) => restricted(p).includes('PRIVATE_CONTACTS') || !PRIVATE_ADDRESS_KINDS.has(a.kind))
        .map((a) => ({ kind: a.kind, value: a.value, source: a.source })),
      eServiceAcceptedAt: p.eServiceAcceptedAt,
      deemedServed: snapshot.parties.some((sp) => sp.partyId === p.id && (sp.facts as readonly string[]).includes('DEEMED_SERVED')),
    })),
    notes: file.notes.filter(notesVisible).map((n) => ({ id: n.id, reason: n.reason, text: n.text, createdAt: n.createdAt, authorRole: n.authorRole })),
    // A claim filed by a brief, its fee and its payment are read by whoever reads that brief (lot 4ط; س74).
    claims: file.claims.filter(ofBrief).map((c) => ({
      id: c.id,
      category: c.category,
      nature: c.nature,
      amountCents: c.amountCents,
      parties: (c.claimants.length > 0 ? c.claimants.map((m) => m.partyId) : c.partyId ? [c.partyId] : [])
        .map((id) => partyName.get(id))
        .filter((name): name is string => name !== undefined),
    })),
    // An envelope still «جاهز» is the court's alone until «تنفيذ» dispatches it (memo row 40).
    services: file.envelopes.filter((e) => envelopeVisible(subject, snapshot, e.status) && (!PREPARATION_PURPOSES.has(e.purpose) || ofParty(e.partyId))).map((e) => ({
      id: e.id,
      party: partyName.get(e.partyId) ?? '',
      purpose: e.purpose,
      channel: e.channel,
      status: e.status,
      dispatchedAt: e.dispatchedAt,
      servedAt: e.servedAt,
      deemedServedAt: e.deemedServedAt,
      proof: e.certificate ? 'CERTIFICATE' : e.receipt ? 'RECEIPT_NOTICE' : null,
      receiptProvisional: e.receipt?.provisional === true,
    })),
    // The limits of lot 4ز: the prosecution's time to those who follow it, the court's eight days to those who may know of the plea.
    // A party's side reads its own reply limits, never the month counter nor another party's reply limit, whose state
    // («استوفي» by a brief) would tell of a brief it may not read yet (lot 4ج, review R4C-1; س74).
    deadlines: visibleLimits.map((t) => limitView(t, t.partyId ? (partyName.get(t.partyId) ?? null) : null, tables.get(t.ruleSetId) ?? null)),
    payments: {
      fees: file.fees.filter(ofBrief).map((f) => ({
        id: f.id,
        filing: f.filing,
        totalCents: f.totalCents,
        assessedAt: f.assessedAt,
        // Read from the assessment as it was stored, as everywhere the amount is shown (independent review IR-26).
        uncertain: storedFeeUncertain(f.breakdown),
      })),
      payments: file.payments.filter((p) => ofBrief(p) && (p.purpose !== FEE_COMPLETION || ofParty(p.payerPartyId))).map((p) => ({
        id: p.id,
        purpose: p.purpose,
        amountCents: p.amountCents,
        status: p.status,
        operationRef: p.operationRef,
        paidAt: p.paidAt,
        uncertain: paidAmountUncertain(p, file.fees),
      })),
      treasury: file.treasury.filter((e) => paidFor(e).every((p) => ofBrief(p)) && (e.purpose !== FEE_COMPLETION || ofParty(paidFor(e)[0]?.payerPartyId ?? null))).map((e) => ({
        id: e.id,
        direction: e.direction,
        purpose: e.purpose,
        amountCents: e.amountCents,
        at: e.at,
        // The entry of a payment reads the payment's mark; one without it, the assessments of the file.
        uncertain: paidAmountUncertain(file.payments.find((p) => p.id === e.paymentId) ?? { purpose: e.purpose, amountCents: e.amountCents, intent: null }, file.fees),
      })),
    },
    // A judgment not yet pronounced exists only for the panel (and for the
    // clerk whose turn it is to sign, through the document itself).
    decisions: file.decisions
      .filter((d) => d.pronouncedAt !== null || !['JUDGMENT', 'APPELLATE_DECISION'].includes(d.kind) || panelSide)
      .map((d) => ({ id: d.id, kind: d.kind, subjectCode: d.subjectCode, issuedAt: d.issuedAt, pronouncedAt: d.pronouncedAt, final: d.final })),
    briefs,
    appearances,
  });
}

/** The view with the data of every tab the subject does not see left empty (decision 93). */
function onlyTabs(tabs: readonly CaseTab[], view: Omit<CaseView, 'tabs'>): CaseView {
  const shows = (tab: CaseTab) => tabs.includes(tab);
  return {
    ...view,
    tabs,
    timeline: shows('timeline') ? view.timeline : [],
    documents: shows('documents') ? view.documents : [],
    parties: shows('parties') ? view.parties : [],
    claims: shows('claims') ? view.claims : [],
    services: shows('services') ? view.services : [],
    deadlines: shows('deadlines') ? view.deadlines : [],
    payments: shows('payments') ? view.payments : { fees: [], payments: [], treasury: [] },
    decisions: shows('decisions') ? view.decisions : [],
    briefs: shows('documents') ? view.briefs : [],
    appearances: shows('parties') ? view.appearances : [],
    notifications: shows('notifications') ? view.notifications : emptyPage<NotificationView>(PAGE_SIZE.notifications),
  };
}

const PRIVATE_ADDRESS_KINDS: ReadonlySet<string> = new Set(['ELECTRONIC', 'PHONE']);

/**
 * The documents in the order they were deposited, each document that attests
 * another one («شهادة توقيع», decision 72) right after the one it attests, when
 * the viewer sees it; otherwise in its own place.
 */
export function withAttestations<T extends { readonly id: string; readonly attestsDocumentId: string | null }>(documents: readonly T[]): T[] {
  const ids = new Set(documents.map((d) => d.id));
  const attached = (d: T) => d.attestsDocumentId !== null && d.attestsDocumentId !== d.id && ids.has(d.attestsDocumentId);
  const placed = new Set<string>();
  const ordered: T[] = [];
  const place = (d: T) => {
    if (placed.has(d.id)) return;
    placed.add(d.id);
    ordered.push(d);
    for (const a of documents) if (a.attestsDocumentId === d.id && attached(a)) place(a);
  };
  for (const d of documents) if (!attached(d)) place(d);
  // Nothing is ever left out of the list, whatever the links.
  for (const d of documents) place(d);
  return ordered;
}

/** The articles kept with a limit's computation, when it kept them. */
function storedArticles(computation: unknown): number[] | null {
  const articles = (typeof computation === 'object' && computation !== null ? computation : {}) as { articles?: unknown };
  return Array.isArray(articles.articles) && articles.articles.every((a) => Number.isInteger(a)) ? (articles.articles as number[]) : null;
}

/**
 * «قيمة مؤقتة غير مؤكدة» for a stored time limit, from what its computation
 * relied on as recorded with it (review P1-A-09), not from the rule table in
 * force today. A computation that does not record it is shown uncertain.
 */
export function computationUncertain(computation: unknown): boolean {
  const uncertainties = (typeof computation === 'object' && computation !== null ? computation : {}) as { uncertainties?: unknown };
  return !Array.isArray(uncertainties.uncertainties) || uncertainties.uncertainties.length > 0;
}

function isLawBasis(value: unknown): value is { kind: 'LAW'; articles: number[] } {
  return typeof value === 'object' && value !== null && (value as { kind?: unknown }).kind === 'LAW' && Array.isArray((value as { articles?: unknown }).articles);
}

/**
 * Kept in the event log, never shown on the file's timeline: the access records, and
 * the facts an act establishes or ends, which the act's own line already shows (decision 73).
 */
// The repairs of a release (release-repairs, completeDemoParties, recodeDemoCaseTypes, restoreOpenListings) are no act of
// the procedure: they stay in the event log, off the file's timeline (independent review of V-01, V-03).
const OFF_TIMELINE: ReadonlySet<string> = new Set([
  'document.downloaded',
  // A brief being drafted is its author's alone (lot 4ب): the file's timeline never tells that one is being prepared.
  'brief.draft.created',
  'brief.draft.updated',
  // A payment that failed or was given up filed nothing (lot 4ط): its author's alone, told on his screen.
  'case.claims.fee-failed',
  // The receipt of a change of address printed (lot 4ي): the change itself shows by its own event.
  'case.address.notice-printed',
  // Lot 4ك: that a judge keeps notes is his alone (س67); a download is an access, as a document read; the receipt of a brief printed
  // and a reminder sent are no act.
  'case.judge-notes.saved',
  'case.file.downloaded',
  'case.brief.receipt-printed',
  'case.time-limit.reminded',
  // The minutes until both signed are their two signers' alone (lot 5ج): the timeline tells of them once, signed.
  'case.minutes.recorded',
  'case.minutes.submitted',
  'case.minutes.returned',
  // Nor that a report is (review of lot 4هـ, R4E-6).
  'expert.report-draft.created',
  'expert.report-draft.updated',
  'signature.verified',
  'case.facts.set',
  'case.facts.cleared',
  'document.visibility.corrected',
  'demo.parties.completed',
  'demo.case.type.recoded',
  'case.hearing.listing.restored',
  // A repeated request answered with its first result (L4D-C7): a technical fact, not an act.
  'case.action.replayed',
]);
/** Acts of the deliberation, secret until pronouncement (art. 108): the panel's alone. */
const DELIBERATION_ACTS: ReadonlySet<string> = new Set(['case.deliberation.open', 'case.judgment.draft', 'case.judgment.sign', 'case.judgment.sign-substitute']);

/**
 * The acts of station 3, the court's alone on the timeline (decision 113, review S-01): which of
 * «تعيين», «تغيير» or «تغيير القاضي المقرر» assigned the rapporteur tells whether the rule's proposal
 * was departed from. The parties read only who their rapporteur is, in the header.
 */
const ASSIGNMENT_ACTS: ReadonlySet<string> = new Set(['case.rapporteur.confirm', 'case.rapporteur.assign-other', 'case.rapporteur.change']);
/**
 * «إنذار بتصحيح المسطرة» and the envelopes it leaves ready are the court's until «تنفيذ» (memo row 40,
 * lot 4d): its addressee learns of it by its service (lots 5 and 6), never from the timeline before.
 */
const FEE_COMPLETION = 'COURT_FEE_COMPLETION';
const COURT_ONLY_ACTS: ReadonlySet<string> = new Set([
  ...ASSIGNMENT_ACTS,
  // The filing of a brief (lot 4ب): its record names no brief, so it is the court's; the side that filed it reads the
  // brief's own event (case.brief.filed), which the timeline shows to whoever reads the brief.
  'case.brief.file',
  'case.brief.file-paper',
  // The month counter (lot 4ج, review R4C-1): opened by a brief of the defendant's side, which the other side may not
  // read yet; it is the rapporteur's limit (art. 104, para. 3), the court's to follow.
  'auto.preparation.month',
  'case.order.cure-defects',
  // The summons, its reissue and another channel (lot 4و): the party learns of them by its summons, at «تنفيذ».
  'case.summons.order',
  'case.summons.reissue',
  'case.service.order-channel',
  // «إحالة على النيابة العامة» (lot 4ز): its order and reason are the court's; the prosecution is told by a notice.
  'case.prosecution.refer',
  // «تنفيذ» (شطر 5أ): the office's work; the parties read each envelope dispatched in «التبليغات», and learn of
  // their summons by its deposit or its delivery (شطر 5د, lot 6).
  'case.envelopes.dispatch',
  // The bailiff's designation and his acts on his envelope (lot 6أ): the office's and the designator's to follow; the
  // other party never reads who serves it, nor when.
  'case.bailiff.designate',
  'envelope.accept',
  'envelope.decline',
  'envelope.start',
  // The expert's request for more money (art. 119, lot 4هـ): its sum and grounds are the court's to weigh.
  'case.expert.request-fee-raise',
  // Lot 4و: more time he asks for, and what he claims for his fees, as the request above.
  'case.expert.request-extension',
  'case.expert.fee-statement',
  // Lot 4ز: the file presented to the prosecution and her time are the court's and hers; the plea confirmed on a brief its
  // opponent may not read yet is read on the brief's own terms (case.incompetence.confirmed names it).
  'case.prosecution.present',
  'case.prosecution.receive',
  'case.prosecution.request-time',
  'case.prosecution.grant-time',
  'case.incompetence.confirm',
  // Lot 4ح: a request for a document is kept from its holder until it is ordered (art. 122); who answered an order, and how, is
  // read in the panel of the orders by those it concerns (core, preparationOrderVisible).
  'case.production.request',
  'case.production.refuse',
  'case.production.impediment',
  'case.production.record-third-service',
  'case.original.answer',
  'case.original.receive',
  'case.fee.complete',
  'case.fee.record-completion',
  'case.order.produce-document',
  'case.order.produce-original',
  'case.order.complete-fee',
  'case.preparation-order.serve-again',
  // Lot 4ك: the act's line names no order; one opened to the parties shows by its own event, which names its document.
  'case.order.written',
  'case.order.record-execution',
]);
/**
 * «تعيين الجلسة» and the roll it updates (lot 4هـ): the parties learn of the hearing by their summons
 * (lot 4و); whether the hearing is earlier than the proposal, and the roll told to the prosecution, are
 * the court's. The header shows the next hearing as before.
 */
const COURT_ONLY_EVENTS: ReadonlySet<string> = new Set([
  'case.rapporteur.assigned',
  'case.bailiff.designated',
  'case.bailiff.designation-ended',
  'case.envelope.assigned',
  'envelope.accepted',
  'envelope.declined',
  'envelope.started',
  // A payment of a measure's sum that failed (review R4D-8): the payer saw it; the other party never reads it.
  'case.investigation.deposit-failed',
  'case.expert.fee-raise-requested',
  'case.expert.extension-requested',
  'case.expert.fee-statement-filed',
  'case.envelope.prepared',
  'case.envelope.superseded',
  'case.envelope.superseded-on-its-way',
  'case.summons.ordered',
  'case.summons.reissued',
  'case.service.channel-ordered',
  'case.hearing.set',
  'case.transition.automatic',
  'case.hearing.roll.recorded',
  // Lot 5ب: the presences are the court's until the minutes tell them (lot 5ج); what was decided is everyone's, at once (art. 630).
  'case.hearing.attendance-marked',
  'case.prosecution.referred',
  // «تنفيذ» and the summons it prints (شطر 5أ): the clerk's signature and the print are the court's until delivery.
  'case.envelope.dispatched',
  'case.envelopes.dispatched',
  'case.summons.printed',
  // The redirection of a warning to the bailiff (F3-04) is the office's work (lot 5د).
  'case.envelope.redirected',
  // The rapporteur opening a file from «ملفات جديدة» (lot 4a): the court's own work, which would
  // date the assignment kept from the parties (decision 113; review of lot 4, L4-R-01).
  'case.file.opened',
  // The lapse of the month counter (lot 4ج, R4C-1): the rapporteur's and the president's.
  'case.month-counter.lapsed',
  // Lot 4ز: the presentation to the prosecution and her time (her conclusions show by their own filing).
  'case.prosecution.presented',
  'case.prosecution.received',
  'case.prosecution.time-requested',
  'case.prosecution.time-granted',
  'case.prosecution.concluded',
  // Lot 5أ: that conclusions told of a brief not served is the court's and the prosecution's.
  'case.prosecution.conclusions-withheld',
  // The text message that tells of a deposit names no envelope, and so whose it is (PH4-R-2): the court's.
  'case.deposit.sms.sent',
  'case.deposit.sms.skipped',
  'case.deposit.sms.failed',
  // Lot 4ح: as their acts above.
  'case.production.requested',
  'case.production.refused',
  'case.production.third-party-served',
  'case.production.impediment-stated',
  'case.original.answered',
  'case.original.received',
  'case.fee.completed',
  'case.fee.completion-failed',
  'case.preparation-order.superseded',
]);

/** Whether a party's side reads a limit of the exchange of briefs (lot 4ج, R4C-1); any other limit, as before. */
export function exchangeLimitVisible(limit: { readonly ruleCode: string; readonly partyId: string | null }, standsForParty: (partyId: string) => boolean): boolean {
  if (limit.ruleCode === 'RETURN_TO_HEARING') return false;
  // A limit this version does not know is not shown to a party (review R4G-10).
  if (!(DEADLINE_CODES as readonly string[]).includes(limit.ruleCode)) return false;
  // The time to object to the expert's fees: each party's own, and never the expert's (art. 197; review R4F-8).
  // Its own time to reply, and its own orders of the preparation (lot 4ح).
  if (OF_ONE_PARTY.includes(limit.ruleCode)) return limit.partyId !== null && standsForParty(limit.partyId);
  return true;
}

export function timelineVisible(
  action: string,
  details: unknown,
  visibleDocumentIds: ReadonlySet<string>,
  panelSide: boolean,
  courtSide: boolean,
  addressedOrderIds: ReadonlySet<string> = new Set(),
  visibleBriefIds: ReadonlySet<string> = new Set(),
  visibleLimitIds: ReadonlySet<string> = new Set(),
  hiddenEnvelopeIds: ReadonlySet<string> = new Set(),
): boolean {
  if (OFF_TIMELINE.has(action)) return false;
  // An event this version does not know, written by a later one while a release runs: the court's alone (review R4G-10).
  if (!courtSide && !isEventAction(action)) return false;
  const d = (typeof details === 'object' && details !== null ? details : {}) as { documentId?: unknown; action?: unknown; briefId?: unknown; timeLimitId?: unknown; envelopeId?: unknown };
  // A brief the viewer may not read (lot 4ب, س74).
  if (typeof d.briefId === 'string' && !visibleBriefIds.has(d.briefId)) return false;
  // A warning whose envelope to the viewer's party was dispatched (C-8; lot 5د).
  if (action === 'case.cure-defects.ordered' && typeof d.documentId === 'string' && addressedOrderIds.has(d.documentId)) return true;
  if (typeof d.documentId === 'string' && !visibleDocumentIds.has(d.documentId)) return false;
  if (action === 'case.transition.recorded' && typeof d.action === 'string' && DELIBERATION_ACTS.has(d.action) && !panelSide) return false;
  // The service of an order of the preparation addressed to another party (F4-24).
  if (typeof d.envelopeId === 'string' && hiddenEnvelopeIds.has(d.envelopeId)) return false;
  // A limit the viewer is not shown, opened, met, ended or extended by an outage (reviews R4C-1 and R4G-3).
  if (!courtSide && typeof d.timeLimitId === 'string' && !visibleLimitIds.has(d.timeLimitId)) return false;
  if (!courtSide && (COURT_ONLY_EVENTS.has(action) || (typeof d.action === 'string' && COURT_ONLY_ACTS.has(d.action)))) return false;
  return true;
}
