import 'server-only';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  authorize,
  cureDefectChecks,
  cureDefectsAddressees,
  cureDefectsDaysValid,
  originalServiceChannel,
  SECURITY_POLICY,
  stripInvisible,
  type CaseSnapshot,
  type FilingCheck,
  type LegalBasis,
  type OriginalServiceChannel,
  type UserSubject,
} from '@mahkama/core';
import type { Prisma } from '@/generated/prisma/client';
import { translator } from '@/i18n/translate';
import { getEnv } from '../config/env';
import { getDb } from '../db';
import { createCaseDocument, sha256Hex } from '../documents/service';
import { documentStore } from '../documents/store';
import { appendEvent, type EventActor } from '../events/append';
import { enqueue } from '../jobs/queue';
import { signAloneInTransaction } from '../signature/service';
import { reviewChecksOf } from './review';

// «إنذار بتدارك البيانات» (case.order.cure-defects, art. 77; Phase 3, lot 4d). The ready text is a
// script (decision 95): one line per defect of «الفحص الأولي» that art. 77 lets the judge warn of,
// from the templates of the message files and the file's data; the judge keeps it, edits it, or
// writes his own (the conception, line 349; row ت-187). The warning itself is his decision: signed
// with his secret, it files a fixed order of the file for the court alone, signed by him alone in
// the act's transaction, and leaves one envelope «جاهز» for each addressee, by the channel the law
// gives him, keeping the days he fixed: «تنفيذ» dispatches it (lot 5), and its service opens the
// limit (lot 6). The act opens no limit, informs nobody, and its text stays in the order alone
// (memo rows 40, 41 and 46).

type Tx = Prisma.TransactionClient;
type Db = Pick<Tx, 'caseFile' | 'caseParty'>;

export const CURE_DEFECTS_ACT = 'case.order.cure-defects';
/** The purpose an envelope of the warning carries. */
export const CURE_DEFECTS_PURPOSE = 'CURE_DEFECTS';
/** The longest text of a warning (characters). */
export const CURE_TEXT_MAX = 6000;
/** The most addressees one warning names. */
const ADDRESSEES_MAX = 20;

const t = translator('ar');

/** The ready text of the warning, from the defects of the checklist (a script): no defect, the intro alone. */
export function readyCureText(checks: readonly FilingCheck[], partyName: (id: string) => string | null): string {
  const lines = cureDefectChecks(checks).map((c) => {
    const name = c.partyKey ? partyName(c.partyKey) : null;
    return t('case.cure.ready.bullet', { line: t(`case.cure.ready.line.${c.code}`, { party: name ?? '' }) });
  });
  return [t('case.cure.ready.intro'), ...new Set(lines)].join('\n');
}

export interface CureAddressee {
  readonly id: string;
  readonly name: string;
  /** chosen by default (the claimants the checklist names) */
  readonly chosen: boolean;
}

export interface CureDraft {
  readonly text: string;
  readonly addressees: readonly CureAddressee[];
}

interface DraftParts {
  readonly text: string;
  readonly defaults: readonly string[];
  readonly parties: readonly { readonly id: string; readonly side: string; readonly displayName: string }[];
}

/**
 * The ready text, the default addressees and the parties, read through `db`: the act passes its
 * transaction, so that what it records is read under the file's lock; the checklist alone is read,
 * not the related files (review of lot 4d, C-2).
 */
async function draftParts(db: Db, caseFileId: string, subject: UserSubject, snapshot: CaseSnapshot, now: Date): Promise<DraftParts> {
  const checks = (await reviewChecksOf(db, caseFileId, subject, snapshot, now)) ?? [];
  const parties = await db.caseParty.findMany({ where: { caseFileId }, orderBy: { position: 'asc' }, select: { id: true, side: true, displayName: true } });
  const names = new Map(parties.map((p) => [p.id, p.displayName]));
  return {
    text: readyCureText(checks, (id) => names.get(id) ?? null),
    defaults: cureDefectsAddressees(checks, parties.map((p) => ({ key: p.id, side: p.side }))),
    parties,
  };
}

/** The ready text and the addressees of the warning, for whoever may give it now; null for anyone else. */
export async function cureDraftOf(caseFileId: string, subject: UserSubject, snapshot: CaseSnapshot, now: Date): Promise<CureDraft | null> {
  const env = getEnv();
  if (!authorize(subject, CURE_DEFECTS_ACT, { kind: 'case', snapshot }, { mode: env.mode, demoToolsEnabled: env.demoToolsEnabled, now }).allowed) return null;
  const parts = await draftParts(getDb(), caseFileId, subject, snapshot, now);
  return { text: parts.text, addressees: parts.parties.map((p) => ({ id: p.id, name: p.displayName, chosen: parts.defaults.includes(p.id) })) };
}

// ---------------------------------------------------------------------------
// The act.

export const CureBody = z.strictObject({
  text: z.string().transform(stripInvisible).pipe(z.string().trim().min(1).max(CURE_TEXT_MAX)),
  days: z.number().refine(cureDefectsDaysValid),
  partyIds: z
    .array(z.uuid())
    .min(1)
    .max(ADDRESSEES_MAX)
    .refine((ids) => new Set(ids).size === ids.length)
    .optional(),
  secret: z.string().min(1).max(SECURITY_POLICY.fields.passwordMax).optional(),
});
export type CureInput = Omit<z.infer<typeof CureBody>, 'secret'>;

export type CureRefusal = 'NO_ADDRESSEE' | 'NOT_A_PARTY';

export interface CureOrderInput {
  readonly caseFileId: string;
  readonly snapshot: CaseSnapshot;
  readonly subject: UserSubject;
  readonly actor: EventActor;
  readonly now: Date;
  readonly value: CureInput;
  readonly legalBasis: LegalBasis;
}

export type CureOutcome =
  | { readonly ok: true; readonly documentId: string; readonly envelopeIds: readonly string[] }
  | { readonly ok: false; readonly refusal: CureRefusal };

/** The envelope's channel for the original channel of the law. */
const ENVELOPE_CHANNEL: Readonly<Record<OriginalServiceChannel, 'ELECTRONIC' | 'BAILIFF'>> = {
  COUNSEL_ACCOUNT: 'ELECTRONIC',
  LITIGANT_ACCOUNT: 'ELECTRONIC',
  INSTITUTION_ACCOUNT: 'ELECTRONIC',
  BAILIFF: 'BAILIFF',
};

/** Fixed bytes of an order, whose hash is signed: its fields in a stable order. */
export function orderBytes(content: Readonly<Record<string, unknown>>): Uint8Array {
  const sorted = Object.fromEntries(Object.keys(content).sort().map((k) => [k, content[k]]));
  return new TextEncoder().encode(`${JSON.stringify(sorted)}\n`);
}

/** Runs inside the act's transaction, after the file's lock; the snapshot is the one rebuilt there. */
export async function orderCureDefects(tx: Tx, input: CureOrderInput): Promise<CureOutcome> {
  const { caseFileId, snapshot, subject, actor, now, value, legalBasis } = input;
  const parts = await draftParts(tx, caseFileId, subject, snapshot, now);
  const partyIds = value.partyIds ?? parts.defaults;
  if (partyIds.length === 0) return { ok: false, refusal: 'NO_ADDRESSEE' };
  // Each addressee a party of this very file, read under its lock (memo row 44).
  const byId = new Map(snapshot.parties.map((p) => [p.partyId, p]));
  if (!partyIds.every((id) => byId.has(id))) return { ok: false, refusal: 'NOT_A_PARTY' };
  const rows = await tx.caseParty.findMany({ where: { caseFileId, id: { in: [...partyIds] } }, select: { id: true, displayName: true, publicEntityKind: true } });
  const row = new Map(rows.map((r) => [r.id, r]));
  const channels = partyIds.map((id) => {
    const party = byId.get(id);
    if (!party) throw new Error('cure-defects: an addressee vanished');
    return originalServiceChannel({
      counselUserIds: party.counselUserIds,
      litigantUserId: party.litigantUserId,
      eServiceAccepted: party.facts.includes('E_SERVICE_ACCEPTED'),
      organizationId: party.organizationId,
      publicEntityKind: row.get(id)?.publicEntityKind ?? null,
    });
  });
  // The ready text compared as the body reads the judge's (review of lot 4d, C-3).
  const readyTextKept = value.text === stripInvisible(parts.text).trim();

  // The order: a document of the file for the court alone, signed by the rapporteur alone.
  const documentId = randomUUID();
  const bytes = orderBytes({
    act: 'CURE_DEFECTS',
    caseFileId,
    text: value.text,
    days: value.days,
    partyIds: [...partyIds],
    partyNames: partyIds.map((id) => row.get(id)?.displayName ?? ''),
    channels,
    readyTextKept,
    actorUserId: subject.userId,
    actorRole: subject.role,
    at: now.toISOString(),
  });
  const storageKey = `cases/${caseFileId}/${documentId}`;
  const sha256 = sha256Hex(bytes);
  // The bytes first: a row never points at a missing object (documents/service.ts).
  await documentStore().put(storageKey, bytes, 'application/json');
  await createCaseDocument(
    tx,
    {
      id: documentId,
      caseFileId,
      storageKey,
      sha256,
      byteSize: bytes.byteLength,
      mediaType: 'application/json',
      docType: 'ORDER',
      title: null,
      declaredNature: null,
      channel: 'ELECTRONIC',
      depositedByUserId: subject.userId,
      depositedByPartyId: null,
      depositedAt: now,
      generated: true,
      simulated: false,
      visibility: 'DEPOSITOR_AND_COURT',
    },
    { actor, legalBasis },
  );
  await signAloneInTransaction(tx, {
    documentId,
    documentSha256: sha256,
    caseFileId,
    purpose: 'RAPPORTEUR_ORDER',
    signer: { userId: subject.userId, roleAssignmentId: subject.roleAssignmentId, role: subject.role },
    actor,
    legalBasis,
  });

  // One envelope «جاهز» per addressee, dispatched to nobody: «تنفيذ» does (lot 5).
  const envelopeIds: string[] = [];
  for (const [i, partyId] of partyIds.entries()) {
    const id = randomUUID();
    const channel = ENVELOPE_CHANNEL[channels[i] ?? 'BAILIFF'];
    await tx.envelope.create({
      data: { id, caseFileId, partyId, purpose: CURE_DEFECTS_PURPOSE, channel, status: 'READY', documentId, fixedDays: value.days, createdAt: now },
    });
    await appendEvent(tx, { action: 'case.envelope.prepared', details: { caseFileId, envelopeId: id, partyId, purpose: CURE_DEFECTS_PURPOSE, channel }, caseFileId, actor, legalBasis });
    envelopeIds.push(id);
  }
  await appendEvent(tx, {
    action: 'case.cure-defects.ordered',
    details: { caseFileId, documentId, days: value.days, envelopes: envelopeIds.length, readyTextKept },
    caseFileId,
    actor,
    legalBasis,
  });
  // The copy of the order is printed by the worker (decision 113, item 4).
  await enqueue(tx, 'case.order.print', { documentId, legalBasis });
  return { ok: true, documentId, envelopeIds };
}
