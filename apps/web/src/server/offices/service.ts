import 'server-only';
import {
  actionScope,
  authorize,
  daysBetween,
  moroccoDay,
  resolveLegalBasis,
  type AuthorizationContext,
  type LegalBasis,
  type UserSubject,
} from '@mahkama/core';
import type { Prisma } from '@/generated/prisma/client';
import { getDb } from '../db';
import { filesWithStaleSummons, readyEnvelopesOf, DISPATCH_ACT, type ReadyEnvelope } from '../cases/dispatch';
import { summonsEffectBarred } from '../cases/summons';
import { caseSnapshot } from '../cases/snapshot';
import { OLDEST_FIRST, scopesWhere } from '../cases/scope';
import { emptyPage, PAGE_SIZE, readPage, withRows, type Page } from '../lists/paging';

// «مكتب التبليغ» (study, «واجهة كتابة الضبط»: «ويتلقى مكتب التبليغ في خانة «طيات جاهزة» ما أمر القاضي بتبليغه،
// وينفذه بزر «تنفيذ» الذي يوزع الطيات على قنوات التبليغ. وتبين لوحة التتبع موقع كل طي لدى كل مفوض قضائي والمدة
// التي انصرمت عليه بالأيام»), Phase 3, شطر 5أ. The page is authorized first (court.service-office.view, on the
// clerk's own court); each list reads that court only, and writes nothing.
//   - «طيات جاهزة»: the files where the core grants the clerk «تنفيذ» (actionScope of case.envelopes.dispatch,
//     IR-11), the one registered longest ago first, each with its ready envelopes and the window's three lines;
//     each file decided again by the core on its snapshot;
//   - «لوحة التتبع»: the envelopes of the court dispatched and not yet returned (موزع، قيد الإنجاز), the one
//     dispatched longest ago first, with the bailiff who holds it when one does and the days elapsed since.

export interface ReadyFile {
  readonly caseFileId: string;
  readonly number: { readonly number: number; readonly code: number; readonly year: number };
  readonly envelopes: readonly ReadyEnvelope[];
  /** «تنفيذ» on this file, as the core grants it: its keys and its basis */
  readonly dispatch: { readonly labelKey: string; readonly effectKey: string; readonly notifiedKey: string; readonly basis: LegalBasis };
  /** why «تنفيذ» would be refused now, said before the clerk signs (F3-02): a summons to a hearing no longer the file's */
  readonly barred: 'SUMMONS_STALE' | null;
}

export interface TrackedEnvelope {
  readonly id: string;
  readonly caseFileId: string;
  readonly number: { readonly number: number; readonly code: number; readonly year: number };
  readonly party: string;
  readonly purpose: string;
  readonly channel: string;
  readonly status: string;
  /** the bailiff who holds the envelope; null until one is designated (lot 6) or for another channel */
  readonly agent: string | null;
  readonly dispatchedAt: Date;
  /** the days elapsed since the dispatch, by the days of Morocco */
  readonly days: number;
  /** the hearing a summons calls to; null for another envelope (F3-47) */
  readonly hearingAt: Date | null;
  /** a summons superseded by «إعادة الاستدعاء», or whose hearing is no longer the file's: no effect is drawn from it (F3-47) */
  readonly superseded: boolean;
}

/** The statuses of an envelope on its way: dispatched, not yet returned. */
const ON_ITS_WAY = ['DISPATCHED', 'IN_PROGRESS'] as const;

export async function readyFiles(subject: UserSubject, courtId: string, context: AuthorizationContext, page = 1): Promise<Page<ReadyFile>> {
  const now = context.now;
  if (!now || subject.courtId !== courtId) return emptyPage(PAGE_SIZE.readyFiles);
  const db = getDb();
  const where: Prisma.CaseFileWhereInput = { AND: [scopesWhere(subject, now, actionScope(subject, DISPATCH_ACT)), { courtId }] };
  const read = await readPage(PAGE_SIZE.readyFiles, page, () => db.caseFile.count({ where }), (window) =>
    db.caseFile.findMany({ where, orderBy: [...OLDEST_FIRST], ...window, select: { id: true, number: true, code: true, year: true } }),
  );
  const envelopes = await readyEnvelopesOf(read.rows.map((f) => f.id));
  const stale = await filesWithStaleSummons(read.rows.map((f) => f.id), now);
  const rows: ReadyFile[] = [];
  for (const f of read.rows) {
    const snapshot = await caseSnapshot(f.id, now);
    if (!snapshot) continue;
    const resource = { kind: 'case' as const, snapshot };
    const decision = authorize(subject, DISPATCH_ACT, resource, context);
    if (!decision.allowed) continue;
    const rule = decision.rule;
    rows.push({
      caseFileId: f.id,
      number: { number: f.number, code: f.code, year: f.year },
      envelopes: envelopes.get(f.id) ?? [],
      dispatch: { labelKey: rule.labelKey, effectKey: rule.effectKey, notifiedKey: rule.notifiedKey, basis: resolveLegalBasis(rule, resource) },
      barred: stale.has(f.id) ? 'SUMMONS_STALE' : null,
    });
  }
  return withRows(read, rows);
}

export async function trackedEnvelopes(subject: UserSubject, courtId: string, context: AuthorizationContext, page = 1): Promise<Page<TrackedEnvelope>> {
  const now = context.now;
  if (!now || subject.courtId !== courtId) return emptyPage(PAGE_SIZE.tracking);
  const db = getDb();
  const where: Prisma.EnvelopeWhereInput = { status: { in: [...ON_ITS_WAY] }, dispatchedAt: { not: null }, caseFile: { courtId } };
  const read = await readPage(PAGE_SIZE.tracking, page, () => db.envelope.count({ where }), (window) =>
    db.envelope.findMany({
      where,
      orderBy: [{ dispatchedAt: 'asc' }, { id: 'asc' }],
      ...window,
      select: {
        id: true,
        purpose: true,
        channel: true,
        status: true,
        agentUserId: true,
        dispatchedAt: true,
        hearingId: true,
        supersededAt: true,
        hearing: { select: { startsAt: true } },
        party: { select: { displayName: true } },
        caseFile: { select: { id: true, number: true, code: true, year: true, nextHearingId: true } },
      },
    }),
  );
  const agentIds = [...new Set(read.rows.map((r) => r.agentUserId).filter((a): a is string => a !== null))];
  const agents = new Map((await db.user.findMany({ where: { id: { in: agentIds } }, select: { id: true, fullName: true } })).map((u) => [u.id, u.fullName]));
  const today = moroccoDay(now);
  return withRows(
    read,
    read.rows.map((r) => {
      const dispatchedAt = r.dispatchedAt ?? now;
      return {
        id: r.id,
        caseFileId: r.caseFile.id,
        number: { number: r.caseFile.number, code: r.caseFile.code, year: r.caseFile.year },
        party: r.party.displayName,
        purpose: r.purpose,
        channel: r.channel,
        status: r.status,
        agent: r.agentUserId ? (agents.get(r.agentUserId) ?? null) : null,
        dispatchedAt,
        // The days elapsed: those strictly between, and the day of today itself.
        days: Math.max(0, daysBetween(moroccoDay(dispatchedAt), today) + 1),
        hearingAt: r.hearing?.startsAt ?? null,
        superseded: summonsEffectBarred(r, r.caseFile.nextHearingId),
      };
    }),
  );
}

// «شهادات ورقية منتظرة» and «طيات مرجوعة بتعذر» (lot «سجل الأعطال والشهادة الورقية»; art. 85 and 86; RV-01). The
// notification office of the court alone, on the page authorized first; each list reads that court only.
//   - «شهادات ورقية منتظرة»: the envelopes dispatched by the clerk, the administrative way or registered mail whose
//     certificate has not come back, the one dispatched longest ago first; each says whether the core grants the
//     clerk «تسجيل شهادة تسليم ورقية» on its file now;
//   - «طيات مرجوعة بتعذر»: the envelopes whose certificate, the bailiff's or on paper, says the service failed,
//     the latest first, with the ground and the day of the attempt.

export interface ReturnRow {
  readonly id: string;
  readonly caseFileId: string;
  readonly number: { readonly number: number; readonly code: number; readonly year: number };
  readonly party: string;
  readonly purpose: string;
  readonly channel: string;
  readonly status: string;
  readonly dispatchedAt: Date;
  /** the days elapsed since the dispatch, by the days of Morocco */
  readonly days: number;
  /** the day of the attempt the certificate records; null while none came back */
  readonly occurredAt: Date | null;
  /** «تسجيل شهادة تسليم ورقية» is granted on its file now */
  readonly recordable: boolean;
  /** the party is a territorial collectivity: its delivery carries the visa of art. 84 (lot 6ب) */
  readonly localAuthority: boolean;
}

const PAPER_CHANNELS = ['CLERK', 'ADMINISTRATIVE', 'REGISTERED_MAIL'] as const;
const FAILED = ['FAILED_UNKNOWN', 'FAILED_MOVED'] as const;
const PAPER_ACT = 'case.certificate.record-paper';

/** The notification office of that court, as the core grants its page (court.service-office.view). */
const ofOffice = (subject: UserSubject, courtId: string, context: AuthorizationContext) =>
  context.now !== undefined && subject.courtId === courtId && authorize(subject, 'court.service-office.view', { kind: 'court', courtId, presidentDeputyUserIds: [] }, context).allowed;

async function returnsPage(subject: UserSubject, courtId: string, context: AuthorizationContext, where: Prisma.EnvelopeWhereInput, latestFirst: boolean, page: number): Promise<Page<ReturnRow>> {
  const now = context.now ?? new Date(0);
  const db = getDb();
  const scoped: Prisma.EnvelopeWhereInput = { AND: [where, { caseFile: { courtId } }] };
  const read = await readPage(PAGE_SIZE.returns, page, () => db.envelope.count({ where: scoped }), (window) =>
    db.envelope.findMany({
      where: scoped,
      orderBy: latestFirst ? [{ dispatchedAt: 'desc' }, { id: 'asc' }] : [{ dispatchedAt: 'asc' }, { id: 'asc' }],
      ...window,
      select: {
        id: true,
        purpose: true,
        channel: true,
        status: true,
        dispatchedAt: true,
        party: { select: { displayName: true, publicEntityKind: true } },
        caseFile: { select: { id: true, number: true, code: true, year: true } },
        certificate: { select: { occurredAt: true } },
      },
    }),
  );
  const today = moroccoDay(now);
  const granted = new Map<string, boolean>();
  const rows: ReturnRow[] = [];
  for (const r of read.rows) {
    let recordable = false;
    if (r.status === 'DISPATCHED') {
      if (!granted.has(r.caseFile.id)) {
        const snapshot = await caseSnapshot(r.caseFile.id, now);
        granted.set(r.caseFile.id, snapshot !== null && authorize(subject, PAPER_ACT, { kind: 'case', snapshot }, context).allowed);
      }
      recordable = granted.get(r.caseFile.id) ?? false;
    }
    const dispatchedAt = r.dispatchedAt ?? now;
    rows.push({
      id: r.id,
      caseFileId: r.caseFile.id,
      number: { number: r.caseFile.number, code: r.caseFile.code, year: r.caseFile.year },
      party: r.party.displayName,
      purpose: r.purpose,
      channel: r.channel,
      status: r.status,
      dispatchedAt,
      days: Math.max(0, daysBetween(moroccoDay(dispatchedAt), today) + 1),
      occurredAt: r.certificate?.occurredAt ?? null,
      recordable,
      localAuthority: r.party.publicEntityKind === 'LOCAL_AUTHORITY',
    });
  }
  return withRows(read, rows);
}

export async function awaitingCertificates(subject: UserSubject, courtId: string, context: AuthorizationContext, page = 1): Promise<Page<ReturnRow>> {
  if (!ofOffice(subject, courtId, context)) return emptyPage(PAGE_SIZE.returns);
  return returnsPage(subject, courtId, context, { status: 'DISPATCHED', dispatchedAt: { not: null }, channel: { in: [...PAPER_CHANNELS] } }, false, page);
}

export async function failedReturns(subject: UserSubject, courtId: string, context: AuthorizationContext, page = 1): Promise<Page<ReturnRow>> {
  if (!ofOffice(subject, courtId, context)) return emptyPage(PAGE_SIZE.returns);
  return returnsPage(subject, courtId, context, { status: { in: [...FAILED] } }, true, page);
}
