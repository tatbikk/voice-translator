import 'server-only';
import { authorize, lastServiceDayCheck, moroccoDay, PROCEDURE_ACTIONS, type EnvelopeSnapshot, type UserSubject } from '@mahkama/core';
import { getEnv } from '../config/env';
import { getDb } from '../db';
import { documentBytes, type StoredDocument } from '../documents/service';
import { holidayCalendar, NoRuleInForceError, timeLimitRules } from '../rules/store';
import { appearanceOf } from '../cases/deposit';
import { envelopeSnapshot } from './snapshot';

// «صندوق الطيات المسندة» (conception, «واجهة المفوض القضائي»; Phase 3, lot 6أ, decision 140): the bailiff's own envelopes,
// dispatched or in progress, and for each what he needs to serve it — its kind, the file's number and court, the party
// to serve and its addresses, the hearing, the last day to serve it and still respect the time to appear (arts. 88 and
// 89, a script), and the printed copy of its document. Never anything else of the file.

/** The envelope kinds the box shows, by purpose. */
const SUMMONS = 'SUMMONS';

export interface BoxEnvelope {
  readonly id: string;
  /** SUMMONS or CURE_DEFECTS */
  readonly purpose: string;
  readonly status: 'DISPATCHED' | 'IN_PROGRESS';
  readonly accepted: boolean;
  /** superseded by «إعادة الاستدعاء» of its party: no effect will be drawn from it (lot 4أ, F3-47; review R4A-1) */
  readonly superseded: boolean;
  readonly fileNumber: string;
  readonly court: string;
  readonly party: { readonly name: string; readonly side: string; readonly personKind: string; readonly publicEntityKind: string | null };
  readonly addresses: readonly { readonly kind: string; readonly value: string }[];
  readonly hearingStartsAt: Date | null;
  /** the last day to serve a summons and respect the time to appear; null for a warning or without a rule in force */
  readonly lastServiceDay: string | null;
  /**
   * «قيمة مؤقتة غير مؤكدة»: the party's place is unknown, taken as the longest (open question 88), or the day relies on
   * what is not settled (a day beyond the calendar, an estimated holiday, an extension: F3-27, lot 6ب)
   */
  readonly lastServiceDayUncertain: boolean;
  /** served on the party itself, never at its counsel's office (art. 78; lot 4د) */
  readonly personal: boolean;
  /** the party is a territorial collectivity: served at its seat in working hours, valid only with its visa (art. 84) */
  readonly localAuthority: boolean;
  /** whole days from today to the last day of service, negative once passed */
  readonly daysLeft: number | null;
  readonly dispatchedAt: Date | null;
  /** the printed copy of its document exists (the worker prints it after «تنفيذ») */
  readonly copyAvailable: boolean;
  /** the acts the core grants the bailiff on it now, in the table's order */
  readonly actions: readonly string[];
}

const ENVELOPE_ACTS = PROCEDURE_ACTIONS.filter((a) => a.resource === 'envelope').map((a) => a.code);

/** The acts the subject may do on the envelope now (the core decides). */
function grantedActs(subject: UserSubject, snapshot: EnvelopeSnapshot, now: Date): string[] {
  const env = getEnv();
  return ENVELOPE_ACTS.filter((code) => authorize(subject, code, { kind: 'envelope', snapshot }, { mode: env.mode, demoToolsEnabled: env.demoToolsEnabled, now }).allowed);
}

const dayDiff = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/** The envelopes whose document is a rapporteur's order, printed for the bailiff (lots 4ج and 4د). */
const ORDER_COPY_PURPOSES: readonly string[] = ['BRIEF', 'READY_NOTICE', 'REPLY_ORDER', 'INVESTIGATION_ORDER', 'INVESTIGATION_COUNSEL', 'EXPERT_SUMMONS', 'EXPERT_SUMMONS_COUNSEL', 'EXPERT_REPORT', 'FEE_ORDER', 'PRODUCTION_ORDER', 'ORIGINAL_ORDER', 'FEE_WARNING'];

/**
 * F4-08 (lot 4د): the documents an envelope carries besides its order: for a brief served, the brief and its exhibits as
 * its order recorded them, each still bearing the hash the order recorded (art. 103, para. 2: the copy of the brief and of
 * its documents is served with it). Nothing else of the file.
 */
export async function envelopeAttachments(envelopeId: string): Promise<{ id: string; sha256: string; title: string | null }[]> {
  const db = getDb();
  const envelope = await db.envelope.findUnique({ where: { id: envelopeId }, select: { caseFileId: true, purpose: true, documentId: true } });
  if (envelope?.purpose !== 'BRIEF' || !envelope.documentId) return [];
  const order = await db.document.findFirst({
    where: { id: envelope.documentId, caseFileId: envelope.caseFileId, docType: 'ORDER' },
    select: { id: true, caseFileId: true, sha256: true, mediaType: true, docType: true, visibility: true, storageKey: true },
  });
  const stored = order ? await documentBytes(order) : null;
  if (!order || stored?.sha256 !== order.sha256) return [];
  let recorded: { id?: unknown; sha256?: unknown }[] = [];
  try {
    const parsed = JSON.parse(Buffer.from(stored.bytes).toString('utf8')) as { act?: unknown; documents?: unknown };
    if (parsed.act === 'BRIEF_SERVICE' && Array.isArray(parsed.documents)) recorded = parsed.documents as { id?: unknown; sha256?: unknown }[];
  } catch {
    return [];
  }
  const wanted = recorded.filter((d): d is { id: string; sha256: string } => typeof d.id === 'string' && typeof d.sha256 === 'string');
  const rows = await db.document.findMany({ where: { caseFileId: envelope.caseFileId, id: { in: wanted.map((d) => d.id) } }, select: { id: true, sha256: true, title: true } });
  return wanted.flatMap((d) => {
    const row = rows.find((r) => r.id === d.id && r.sha256 === d.sha256);
    return row ? [{ id: row.id, sha256: row.sha256, title: row.title }] : [];
  });
}

/** One of those documents, or null (the route answers 404). */
export async function envelopeAttachment(envelopeId: string, documentId: string): Promise<StoredDocument | null> {
  const listed = await envelopeAttachments(envelopeId);
  if (!listed.some((d) => d.id === documentId)) return null;
  return getDb().document.findFirst({
    where: { id: documentId },
    select: { id: true, caseFileId: true, sha256: true, mediaType: true, docType: true, visibility: true, storageKey: true },
  });
}

/** The printed copy of the envelope's document: the summons signed and printed, or the warning's copy for its party. */
export async function envelopeCopy(envelopeId: string): Promise<StoredDocument | null> {
  const db = getDb();
  const envelope = await db.envelope.findUnique({ where: { id: envelopeId }, select: { caseFileId: true, partyId: true, purpose: true, documentId: true } });
  if (!envelope?.documentId) return null;
  // A brief served and the notice that the case is ready (lot 4ج): the printed copy of the rapporteur's order.
  const where =
    envelope.purpose === SUMMONS
      ? { caseFileId: envelope.caseFileId, attestsDocumentId: envelope.documentId, docType: 'SUMMONS_COPY' as const }
      : ORDER_COPY_PURPOSES.includes(envelope.purpose)
        ? { caseFileId: envelope.caseFileId, attestsDocumentId: envelope.documentId, docType: { in: ['ORDER_COPY', 'EXPERT_RECORD_COPY'] } }
        : { caseFileId: envelope.caseFileId, attestsDocumentId: envelope.documentId, docType: 'CURE_DEFECTS_COPY' as const, addresseePartyId: envelope.partyId };
  return db.document.findFirst({
    where,
    orderBy: { depositedAt: 'asc' },
    select: { id: true, caseFileId: true, sha256: true, mediaType: true, docType: true, visibility: true, storageKey: true },
  });
}

/** The last day to serve the summons of a party and still respect its time to appear (arts. 88 and 89). */
async function lastDayFor(partyId: string, preparedAt: Date, hearingStartsAt: Date, now: Date): Promise<{ day: string | null; uncertain: boolean }> {
  try {
    const appearance = await appearanceOf(getDb(), partyId, preparedAt);
    const rules = await timeLimitRules(now);
    const rule = rules.rules.find((r) => r.code === appearance.code);
    if (!rule) return { day: null, uncertain: false };
    const calendar = await holidayCalendar(now);
    const check = lastServiceDayCheck({ rule, settings: rules.settings, hearingDay: moroccoDay(hearingStartsAt), calendar });
    return { day: check.day, uncertain: check.day !== null && (appearance.uncertainties.length > 0 || check.uncertainties.length > 0) };
  } catch (error) {
    if (error instanceof NoRuleInForceError) return { day: null, uncertain: false };
    throw error;
  }
}

const SELECT = {
  id: true,
  purpose: true,
  status: true,
  createdAt: true,
  acceptedAt: true,
  supersededAt: true,
  personal: true,
  dispatchedAt: true,
  partyId: true,
  caseFile: { select: { number: true, code: true, year: true, court: { select: { name: true } } } },
  party: {
    select: {
      displayName: true,
      side: true,
      personKind: true,
      publicEntityKind: true,
      addresses: { where: { supersededAt: null }, orderBy: { validFrom: 'asc' as const }, select: { kind: true, value: true } },
    },
  },
  hearing: { select: { startsAt: true } },
} as const;

async function boxEnvelope(subject: UserSubject, row: Awaited<ReturnType<typeof rowsOf>>[number], now: Date): Promise<BoxEnvelope | null> {
  const snapshot = await envelopeSnapshot(row.id);
  const env = getEnv();
  if (!snapshot || !authorize(subject, 'envelope.view', { kind: 'envelope', snapshot }, { mode: env.mode, demoToolsEnabled: env.demoToolsEnabled, now }).allowed) return null;
  const last = row.purpose === SUMMONS && row.hearing ? await lastDayFor(row.partyId, row.createdAt, row.hearing.startsAt, now) : { day: null, uncertain: false };
  return {
    id: row.id,
    purpose: row.purpose,
    status: row.status === 'IN_PROGRESS' ? 'IN_PROGRESS' : 'DISPATCHED',
    accepted: row.acceptedAt !== null,
    superseded: row.supersededAt !== null,
    fileNumber: `${String(row.caseFile.number)}/${String(row.caseFile.code)}/${String(row.caseFile.year)}`,
    court: row.caseFile.court.name,
    party: { name: row.party.displayName, side: row.party.side, personKind: row.party.personKind, publicEntityKind: row.party.publicEntityKind },
    addresses: row.party.addresses.map((a) => ({ kind: a.kind, value: a.value })),
    hearingStartsAt: row.hearing?.startsAt ?? null,
    lastServiceDay: last.day,
    lastServiceDayUncertain: last.uncertain,
    personal: row.personal,
    localAuthority: row.party.publicEntityKind === 'LOCAL_AUTHORITY',
    daysLeft: last.day ? dayDiff(moroccoDay(now), last.day) : null,
    dispatchedAt: row.dispatchedAt,
    copyAvailable: (await envelopeCopy(row.id)) !== null,
    actions: grantedActs(subject, snapshot, now),
  };
}

function rowsOf(where: { agentUserId: string; id?: string }) {
  return getDb().envelope.findMany({ where: { ...where, status: { in: ['DISPATCHED', 'IN_PROGRESS'] } }, select: SELECT, take: 500 });
}

/** The bailiff's envelopes, the nearest last day of service first, then the nearest hearing, then the oldest dispatched. */
export async function bailiffBox(subject: UserSubject, now: Date): Promise<BoxEnvelope[]> {
  const out: BoxEnvelope[] = [];
  for (const row of await rowsOf({ agentUserId: subject.userId })) {
    const item = await boxEnvelope(subject, row, now);
    if (item) out.push(item);
  }
  const key = (e: BoxEnvelope) => [e.lastServiceDay ?? '9999-12-31', e.hearingStartsAt?.toISOString() ?? '9999', e.dispatchedAt?.toISOString() ?? '9999', e.id];
  return out.sort((a, b) => {
    const [ka, kb] = [key(a), key(b)];
    for (let i = 0; i < ka.length; i += 1) {
      const c = (ka[i] ?? '').localeCompare(kb[i] ?? '');
      if (c !== 0) return c;
    }
    return 0;
  });
}

/** One envelope of the bailiff, or null when it is not his (the caller answers 404). */
export async function bailiffEnvelope(subject: UserSubject, envelopeId: string, now: Date): Promise<BoxEnvelope | null> {
  const [row] = await rowsOf({ agentUserId: subject.userId, id: envelopeId });
  return row ? boxEnvelope(subject, row, now) : null;
}
