import 'server-only';
import { authorize, benchHoldsRapporteur, briefVisible, formatCaseNumber, LISTING_ENDS_UNDECIDED, SERVICE_NOT_DONE, withheldFrom, type CaseFact, type CaseSnapshot, type HearingMode, type ProsecutionAttendance, type UserSubject } from '@mahkama/core';
import { getEnv } from '../config/env';
import { getDb } from '../db';
import { presentationOf } from '../prosecution/view';
import { depositsSince, previousHearingOf, type Deposit } from './deposits';
import { LAST_MODE, modeOf } from './resource';
import { compositionOf, type CompositionView } from './roll';
import { servicesFor, type PartyService } from './service-state';

// «ورقة الجلسة» (conception, lines 73 and 369; arts. 20, 21 and 109; ت-048 and ت-268; Phase 5, lot 5أ): for the judges of the file
// alone (core, case.hearing-sheet.view), before its hearing: the state of the file, what was done in it and what is left, read by
// rules from its data. A script: no summary of a brief (Phase 8), no text of one, no judge's note, no note of the registry.
//
// The presence of the prosecution and her written conclusions are two boxes: neither is ever taken from the other (art. 21).

/** The facts of the file that leave something to do before it is judged, each a line of the sheet. */
const LEFT_FACTS = [
  'INCOMPETENCE_PENDING',
  'BRIEF_UNSERVED',
  'REPLY_TIME_OPEN',
  'INVESTIGATION_ONGOING',
  'REPORT_RETURNED',
  'CHALLENGE_PENDING',
  'PROSECUTION_TIME_PENDING',
  'PRODUCTION_REQUESTED',
  'PRODUCTION_AWAITED',
  'ORIGINAL_AWAITED',
  'FEE_AWAITED',
  'CERTIFICATE_TO_ASSESS',
  'WRITTEN_ORDER_AWAITED',
  'OUTAGE_EXTENSION_PROVISIONAL',
] as const satisfies readonly CaseFact[];

export type LeftCode = (typeof LEFT_FACTS)[number] | 'COMPOSITION_MISSING' | 'RAPPORTEUR_NOT_SITTING' | 'NOT_READY' | 'PARTY_NOT_CALLED' | 'PARTY_SERVICE_OPEN' | 'APPEARANCE_SHORT' | 'PROSECUTION_NOT_CONCLUDED';
export type DoneCode =
  | 'REGISTERED'
  | 'RAPPORTEUR_ASSIGNED'
  | 'REFERRED_TO_PROSECUTION'
  | 'PRESENTED_TO_PROSECUTION'
  | 'INCOMPETENCE_RAISED'
  | 'INCOMPETENCE_JUDGED'
  | 'BRIEF_FILED'
  | 'INVESTIGATION_ORDERED'
  | 'DEPOSIT_MADE'
  | 'REPORT_DEPOSITED'
  | 'INVESTIGATION_HELD'
  | 'DECLARED_READY'
  | 'HEARING_DECIDED';

export interface DoneStep {
  readonly code: DoneCode;
  readonly at: Date;
  /** the kind of brief, of measure, or the outcome of a hearing */
  readonly detail: string | null;
  readonly partyName: string | null;
  /** a brief served or not; whether the court has jurisdiction, once judged */
  readonly flag: boolean | null;
  /** a brief filed once the case was declared ready: the court takes no account of it (art. 106) */
  readonly afterReady: boolean;
}

export interface LeftStep {
  readonly code: LeftCode;
  readonly partyName: string | null;
  /** the state of a party's service */
  readonly detail: string | null;
}

export interface HearingSheet {
  readonly caseFileId: string;
  readonly number: string;
  readonly subject: string | null;
  readonly caseType: string | null;
  readonly status: string;
  readonly rapporteurName: string | null;
  readonly hearing: { readonly hearingId: string; readonly startsAt: Date; readonly room: string; readonly panelName: string; readonly mode: HearingMode; readonly composition: CompositionView | null };
  readonly parties: readonly { readonly partyId: string; readonly name: string; readonly side: string; readonly counsel: readonly string[]; readonly service: PartyService }[];
  readonly done: readonly DoneStep[];
  readonly left: readonly LeftStep[];
  readonly previousHearingAt: Date | null;
  readonly deposits: readonly Deposit[];
  readonly limits: readonly { readonly ruleCode: string; readonly partyName: string | null; readonly lastDay: string }[];
  /** null when the file was not referred to the prosecution (arts. 18 to 20) */
  readonly prosecution: {
    /** her presence, as the clerk marked it in this hearing (lot 5ب); null: nothing marked, and nothing presumed */
    readonly attendance: ProsecutionAttendance | null;
    /** her written conclusions; `withheld`: they tell of a brief not served, and the parties who may not read it do not read them */
    readonly conclusions: readonly { readonly documentId: string; readonly filedAt: Date; readonly late: boolean; readonly withheld: boolean }[];
  } | null;
}

/** The sheet of the file for its hearing; null for whoever may not read it, and for a file listed in no hearing. */
export async function hearingSheetOf(subject: UserSubject, snapshot: CaseSnapshot, now: Date): Promise<HearingSheet | null> {
  const env = getEnv();
  if (!authorize(subject, 'case.hearing-sheet.view', { kind: 'case', snapshot }, { mode: env.mode, demoToolsEnabled: env.demoToolsEnabled, now }).allowed) return null;
  const db = getDb();
  const { caseFileId } = snapshot;
  const file = await db.caseFile.findUniqueOrThrow({
    where: { id: caseFileId },
    select: {
      number: true,
      code: true,
      year: true,
      subject: true,
      caseType: true,
      registeredAt: true,
      referredToProsecutionAt: true,
      rapporteur: { select: { fullName: true } },
      nextHearing: { select: { id: true, courtId: true, panelId: true, startsAt: true, room: true, panel: { select: { name: true } }, modeDecisions: LAST_MODE } },
      parties: { orderBy: { position: 'asc' }, select: { id: true, displayName: true, side: true, representations: { where: { endedAt: null }, select: { lawyer: { select: { fullName: true } } } } } },
      listings: { select: { attendances: { orderBy: { version: 'desc' }, take: 1, select: { prosecution: true } }, outcome: true, listedAt: true, hearingId: true, hearing: { select: { startsAt: true } } } },
      assignments: { orderBy: { createdAt: 'desc' }, take: 1, select: { createdAt: true } },
      briefs: { orderBy: { filedAt: 'asc' }, select: { kind: true, filedAt: true, servedAt: true, partyId: true, filedAfterReady: true } },
      investigations: { orderBy: { createdAt: 'asc' }, select: { kind: true, createdAt: true, depositedAt: true, reportDepositedAt: true, heldAt: true } },
      incompetencePlea: { select: { confirmedAt: true, judgedAt: true, competent: true } },
      timeLimits: { where: { status: 'RUNNING', endsAt: { gt: now } }, orderBy: { endsAt: 'asc' }, select: { ruleCode: true, partyId: true, lastDay: true } },
    },
  });
  const hearing = file.nextHearing;
  if (!hearing) return null;
  const [composition, ready, presentation] = await Promise.all([
    compositionOf(subject, { hearingId: hearing.id, courtId: hearing.courtId, panelId: hearing.panelId }),
    db.event.findFirst({ where: { caseFileId, action: 'case.declared-ready' }, orderBy: { seq: 'desc' }, select: { occurredAt: true } }),
    presentationOf(subject, snapshot, now),
  ]);
  const on = { hearingId: hearing.id, startsAt: hearing.startsAt };
  const listing = file.listings.find((l) => l.hearingId === hearing.id && l.outcome === null);
  const listedAt = listing?.listedAt ?? null;
  const marked = (listing?.attendances[0]?.prosecution ?? null) as ProsecutionAttendance | null;
  const services = new Map((await servicesFor(snapshot, on, listedAt, now)).map((s) => [s.partyId, s]));
  const nameOf = (id: string | null) => file.parties.find((p) => p.id === id)?.displayName ?? null;
  const parties = file.parties.flatMap((p) => {
    const service = services.get(p.id);
    return service ? [{ partyId: p.id, name: p.displayName, side: p.side, counsel: p.representations.map((r) => r.lawyer.fullName), service }] : [];
  });
  const previousHearingAt = await previousHearingOf(caseFileId, on);

  const done: DoneStep[] = [];
  const step = (code: DoneCode, at: Date | null | undefined, extra: Partial<Omit<DoneStep, 'code' | 'at'>> = {}) => {
    if (at) done.push({ code, at, detail: null, partyName: null, flag: null, afterReady: false, ...extra });
  };
  step('REGISTERED', file.registeredAt);
  step('RAPPORTEUR_ASSIGNED', file.assignments[0]?.createdAt);
  step('REFERRED_TO_PROSECUTION', file.referredToProsecutionAt);
  step('PRESENTED_TO_PROSECUTION', presentation?.presentedAt);
  step('INCOMPETENCE_RAISED', file.incompetencePlea?.confirmedAt);
  step('INCOMPETENCE_JUDGED', file.incompetencePlea?.judgedAt, { flag: file.incompetencePlea?.competent ?? null });
  for (const b of file.briefs.filter((x) => briefVisible(subject, snapshot, x))) step('BRIEF_FILED', b.filedAt, { detail: b.kind, partyName: nameOf(b.partyId), flag: b.servedAt !== null, afterReady: b.filedAfterReady });
  for (const i of file.investigations) {
    step('INVESTIGATION_ORDERED', i.createdAt, { detail: i.kind });
    step('DEPOSIT_MADE', i.depositedAt, { detail: i.kind });
    step('REPORT_DEPOSITED', i.reportDepositedAt, { detail: i.kind });
    step('INVESTIGATION_HELD', i.heldAt, { detail: i.kind });
  }
  step('DECLARED_READY', ready?.occurredAt);
  for (const l of file.listings) if (l.outcome !== null && !(LISTING_ENDS_UNDECIDED as readonly string[]).includes(l.outcome)) step('HEARING_DECIDED', l.hearing.startsAt, { detail: l.outcome });
  done.sort((a, b) => a.at.getTime() - b.at.getTime());

  const left: LeftStep[] = [];
  const remains = (code: LeftCode, partyName: string | null = null, detail: string | null = null) => left.push({ code, partyName, detail });
  if (!composition) remains('COMPOSITION_MISSING');
  else if (!benchHoldsRapporteur({ version: composition.version, presidentUserId: composition.president.userId, memberUserIds: composition.members.map((m) => m.userId), clerkUserId: composition.clerk.userId }, snapshot.rapporteurUserId)) remains('RAPPORTEUR_NOT_SITTING');
  if (snapshot.status !== 'READY' && snapshot.status !== 'IN_DELIBERATION') remains('NOT_READY');
  for (const p of parties) {
    if (p.service.state === 'NOT_CALLED') remains('PARTY_NOT_CALLED', p.name);
    else if (SERVICE_NOT_DONE.includes(p.service.state)) remains('PARTY_SERVICE_OPEN', p.name, p.service.state);
    else if (p.service.appearanceShort) remains('APPEARANCE_SHORT', p.name);
  }
  for (const fact of LEFT_FACTS) if (snapshot.facts.includes(fact)) remains(fact);
  if (snapshot.facts.includes('PRESENTED_TO_PROSECUTION') && !snapshot.facts.includes('PROSECUTION_CONCLUDED')) remains('PROSECUTION_NOT_CONCLUDED');

  const conclusions =
    presentation?.conclusions ??
    (await db.document.findMany({ where: { caseFileId, docType: 'PROSECUTION_CONCLUSIONS', generated: false, withdrawnAt: null }, orderBy: { depositedAt: 'asc' }, select: { id: true, depositedAt: true } })).map((d) => ({ documentId: d.id, filedAt: d.depositedAt, late: false }));
  return {
    caseFileId,
    number: formatCaseNumber(file),
    subject: file.subject,
    caseType: file.caseType,
    status: snapshot.status,
    rapporteurName: file.rapporteur?.fullName ?? null,
    hearing: { ...on, room: hearing.room, panelName: hearing.panel.name, mode: modeOf(hearing.modeDecisions), composition },
    parties,
    done,
    left,
    previousHearingAt,
    deposits: await depositsSince(subject, snapshot, previousHearingAt),
    limits: file.timeLimits.map((l) => ({ ruleCode: l.ruleCode, partyName: nameOf(l.partyId), lastDay: l.lastDay })),
    prosecution: snapshot.facts.includes('REFERRED_TO_PROSECUTION')
      ? { attendance: marked, conclusions: conclusions.map((c) => ({ ...c, withheld: withheldFrom(snapshot, c.documentId).length > 0 })) }
      : null,
  };
}
