import 'server-only';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  authorize,
  CURE_ACTION_CONDITIONS,
  CURE_GROUNDS,
  CURE_PRIOR_PROCEDURES,
  cureChoiceValid,
  cureDefaultGrounds,
  cureDefectChecks,
  cureDefectsDaysValid,
  cureGroundArticles,
  cureWarningAddressees,
  cureWarningBasis,
  originalServiceChannel,
  SECURITY_POLICY,
  stripInvisible,
  type CaseSnapshot,
  type CureActionCondition,
  type CureGround,
  type CurePriorProcedure,
  type FilingCheck,
  type LegalBasis,
  type OriginalServiceChannel,
  type UserSubject,
} from '@mahkama/core';
import { composeCureText, type CureTextParts } from '@/components/case/cure-text';
import type { Prisma } from '@/generated/prisma/client';
import { translator } from '@/i18n/translate';
import { getEnv } from '../config/env';
import { getDb } from '../db';
import { createCaseDocument, sha256Hex } from '../documents/service';
import { documentStore } from '../documents/store';
import { appendEvent, type EventActor } from '../events/append';
import { enqueue } from '../jobs/queue';
import { signAloneInTransaction } from '../signature/service';
import { withServiceableAccounts } from '../accounts/usable';
import { reviewChecksOf } from './review';

// «إنذار بتصحيح المسطرة» (case.order.cure-defects, arts. 11 and 77; Phase 3, lot 4d; named and given its
// grounds by the owner's decision of 8 December 2026, decision 124; the code stays, so that the event
// log keeps one name for the act). The warning carries one ground at least of the core's list, which the
// judge ticks: the checklist pre-fills the statements and the signature (art. 77), never the conditions
// of the action (art. 11). The ready text is a script (decision 95): one block per ground, the statements
// with one line per defect of «الفحص الأولي» that art. 77 lets the judge warn of, from the templates of
// the message files and the file's data (components/case/cure-text.ts); the judge keeps it, edits it, or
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

/** The pieces of the ready text, from the defects of the checklist and the message files (a script). */
export function readyCureParts(checks: readonly FilingCheck[], partyName: (id: string) => string | null): CureTextParts {
  const lines = cureDefectChecks(checks)
    .filter((c) => c.code !== 'APPLICATION_NOT_SIGNED')
    .map((c) => {
      const name = c.partyKey ? partyName(c.partyKey) : null;
      return t('case.cure.ready.bullet', { line: t(`case.cure.ready.line.${c.code}`, { party: name ?? '' }) });
    });
  return {
    statements: [t('case.cure.ready.intro'), ...new Set(lines)].join('\n'),
    unsigned: t('case.cure.ready.ground.UNSIGNED'),
    conditions: t('case.cure.ready.ground.ACTION_CONDITIONS'),
    conditionNames: Object.fromEntries(CURE_ACTION_CONDITIONS.map((c) => [c, t(`case.cure.condition.${c}`)])) as Record<CureActionCondition, string>,
    separator: t('case.cure.ready.conditions.separator'),
    lastSeparator: t('case.cure.ready.conditions.last'),
    prior: Object.fromEntries(CURE_PRIOR_PROCEDURES.map((p) => [p, t(`case.cure.ready.prior.${p}`)])) as Record<CurePriorProcedure, string>,
    other: t('case.cure.ready.ground.OTHER'),
  };
}

export interface CureAddressee {
  readonly id: string;
  readonly name: string;
  /** chosen by default for the grounds the checklist pre-fills */
  readonly chosen: boolean;
  /** the grounds for which it is chosen by default (decision 117 as amended by decision 124) */
  readonly grounds: readonly CureGround[];
}

export interface CureDraft {
  /** the ready text of the grounds pre-filled */
  readonly text: string;
  readonly parts: CureTextParts;
  /** the grounds the checklist pre-fills: the statements and the signature, never art. 11 */
  readonly defaultGrounds: readonly CureGround[];
  /** the articles of each ground and of each prior procedure, in the file's degree */
  readonly groundArticles: Readonly<Record<CureGround, readonly number[]>>;
  readonly priorArticles: Readonly<Record<CurePriorProcedure, readonly number[]>>;
  /** the article a warning rests on when no ground chosen gives one, provisional (review of the grounds, C-4) */
  readonly fallbackArticles: readonly number[];
  readonly addressees: readonly CureAddressee[];
}

interface DraftParts {
  readonly parts: CureTextParts;
  readonly checks: readonly FilingCheck[];
  readonly parties: readonly { readonly id: string; readonly side: string; readonly displayName: string }[];
}

const articlesOf = (basis: LegalBasis): readonly number[] => (basis.kind === 'LAW' ? basis.articles : []);

const sidesOf = (parties: DraftParts['parties']) => parties.map((p) => ({ key: p.id, side: p.side }));

/**
 * The ready text, the default addressees and the parties, read through `db`: the act passes its
 * transaction, so that what it records is read under the file's lock; the checklist alone is read,
 * not the related files (review of lot 4d, C-2).
 */
async function draftParts(db: Db, caseFileId: string, subject: UserSubject, snapshot: CaseSnapshot, now: Date): Promise<DraftParts> {
  const checks = (await reviewChecksOf(db, caseFileId, subject, snapshot, now)) ?? [];
  const parties = await db.caseParty.findMany({ where: { caseFileId }, orderBy: { position: 'asc' }, select: { id: true, side: true, displayName: true } });
  const names = new Map(parties.map((p) => [p.id, p.displayName]));
  return { parts: readyCureParts(checks, (id) => names.get(id) ?? null), checks, parties };
}

/** The ready text and the addressees of the warning, for whoever may give it now; null for anyone else. */
export async function cureDraftOf(caseFileId: string, subject: UserSubject, snapshot: CaseSnapshot, now: Date): Promise<CureDraft | null> {
  const env = getEnv();
  if (!authorize(subject, CURE_DEFECTS_ACT, { kind: 'case', snapshot }, { mode: env.mode, demoToolsEnabled: env.demoToolsEnabled, now }).allowed) return null;
  const draft = await draftParts(getDb(), caseFileId, subject, snapshot, now);
  const defaultGrounds = cureDefaultGrounds(draft.checks);
  const defaults = cureWarningAddressees(defaultGrounds, draft.checks, sidesOf(draft.parties));
  const byGround = new Map(CURE_GROUNDS.map((g) => [g, cureWarningAddressees([g], draft.checks, sidesOf(draft.parties))]));
  return {
    text: composeCureText(draft.parts, { grounds: defaultGrounds, conditions: [], priorProcedure: null, priorLaw: '', otherGround: '' }),
    parts: draft.parts,
    defaultGrounds,
    groundArticles: Object.fromEntries(CURE_GROUNDS.map((g) => [g, cureGroundArticles(g, snapshot.kind)])) as Record<CureGround, readonly number[]>,
    priorArticles: Object.fromEntries(CURE_PRIOR_PROCEDURES.map((p) => [p, cureGroundArticles('PRIOR_PROCEDURE', snapshot.kind, p)])) as Record<CurePriorProcedure, readonly number[]>,
    fallbackArticles: articlesOf(cureWarningBasis({ grounds: ['OTHER'], priorProcedure: null }, snapshot.kind)),
    addressees: draft.parties.map((p) => ({
      id: p.id,
      name: p.displayName,
      chosen: defaults.includes(p.id),
      grounds: CURE_GROUNDS.filter((g) => byGround.get(g)?.includes(p.id)),
    })),
  };
}

// ---------------------------------------------------------------------------
// The act.

/** The longest ground the judge writes himself (characters). */
export const CURE_OTHER_MAX = 1000;

const uniqueList = (values: readonly string[]) => new Set(values).size === values.length;

export const CureBody = z
  .strictObject({
    grounds: z.array(z.enum(CURE_GROUNDS)).min(1).max(CURE_GROUNDS.length).refine(uniqueList),
    conditions: z.array(z.enum(CURE_ACTION_CONDITIONS)).max(CURE_ACTION_CONDITIONS.length).refine(uniqueList).optional(),
    priorProcedure: z.enum(CURE_PRIOR_PROCEDURES).optional(),
    otherGround: z.string().transform(stripInvisible).pipe(z.string().trim().min(1).max(CURE_OTHER_MAX)).optional(),
    // The procedure another law requires, named by the judge: the order names it (review of the grounds, C-2).
    priorLaw: z.string().transform(stripInvisible).pipe(z.string().trim().min(1).max(CURE_OTHER_MAX)).optional(),
    text: z.string().transform(stripInvisible).pipe(z.string().trim().min(1).max(CURE_TEXT_MAX)),
    days: z.number().refine(cureDefectsDaysValid),
    partyIds: z
      .array(z.uuid())
      .min(1)
      .max(ADDRESSEES_MAX)
      .refine((ids) => new Set(ids).size === ids.length)
      .optional(),
    secret: z.string().min(1).max(SECURITY_POLICY.fields.passwordMax).optional(),
  })
  // The core's rule of a choice (decision 124), and the judge's own ground written with it alone.
  .refine((b) => cureChoiceValid({ grounds: b.grounds, conditions: b.conditions ?? [], priorProcedure: b.priorProcedure ?? null }))
  .refine((b) => b.grounds.includes('OTHER') === (b.otherGround !== undefined))
  .refine((b) => (b.priorProcedure === 'OTHER_LAW') === (b.priorLaw !== undefined));
export type CureInput = Omit<z.infer<typeof CureBody>, 'secret'>;

export type CureRefusal = 'NO_ADDRESSEE' | 'NOT_A_PARTY';

export interface CureOrderInput {
  readonly caseFileId: string;
  readonly snapshot: CaseSnapshot;
  readonly subject: UserSubject;
  readonly actor: EventActor;
  readonly now: Date;
  readonly value: CureInput;
}

export type CureOutcome =
  | { readonly ok: true; readonly documentId: string; readonly envelopeIds: readonly string[]; readonly legalBasis: LegalBasis }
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
  const { caseFileId, snapshot, subject, actor, now, value } = input;
  const draft = await draftParts(tx, caseFileId, subject, snapshot, now);
  const choice = { grounds: value.grounds, conditions: value.conditions ?? [], priorProcedure: value.priorProcedure ?? null };
  // The act rests on the articles of the grounds chosen (decision 124).
  const legalBasis: LegalBasis = cureWarningBasis(choice, snapshot.kind);
  const partyIds = value.partyIds ?? cureWarningAddressees(value.grounds, draft.checks, sidesOf(draft.parties));
  if (partyIds.length === 0) return { ok: false, refusal: 'NO_ADDRESSEE' };
  // Each addressee a party of this very file, read under its lock (memo row 44).
  const byId = new Map(snapshot.parties.map((p) => [p.partyId, p]));
  if (!partyIds.every((id) => byId.has(id))) return { ok: false, refusal: 'NOT_A_PARTY' };
  const rows = await tx.caseParty.findMany({ where: { caseFileId, id: { in: [...partyIds] } }, select: { id: true, displayName: true, publicEntityKind: true } });
  const row = new Map(rows.map((r) => [r.id, r]));
  // Never in an account that no longer receives service (شطر 5ب, decision 131).
  const channels = await Promise.all(
    partyIds.map(async (id) => {
      const party = byId.get(id);
      if (!party) throw new Error('cure-defects: an addressee vanished');
      return originalServiceChannel(
        await withServiceableAccounts(tx, {
          counselUserIds: party.counselUserIds,
          litigantUserId: party.litigantUserId,
          eServiceAccepted: party.facts.includes('E_SERVICE_ACCEPTED'),
          organizationId: party.organizationId,
          publicEntityKind: row.get(id)?.publicEntityKind ?? null,
        }),
      );
    }),
  );
  // The ready text compared as the body reads the judge's (review of lot 4d, C-3).
  const ready = composeCureText(draft.parts, { ...choice, priorLaw: value.priorLaw ?? '', otherGround: value.otherGround ?? '' });
  const readyTextKept = value.text === stripInvisible(ready).trim();

  // The order: a document of the file for the court alone, signed by the rapporteur alone.
  const documentId = randomUUID();
  const bytes = orderBytes({
    act: 'CURE_DEFECTS',
    caseFileId,
    grounds: CURE_GROUNDS.filter((g) => choice.grounds.includes(g)),
    conditions: CURE_ACTION_CONDITIONS.filter((c) => choice.conditions.includes(c)),
    priorProcedure: choice.priorProcedure,
    priorLaw: value.priorLaw ?? null,
    otherGround: value.otherGround ?? null,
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
    details: {
      caseFileId,
      documentId,
      days: value.days,
      envelopes: envelopeIds.length,
      readyTextKept,
      grounds: CURE_GROUNDS.filter((g) => choice.grounds.includes(g)).join(':'),
      conditions: choice.conditions.length > 0 ? CURE_ACTION_CONDITIONS.filter((c) => choice.conditions.includes(c)).join(':') : null,
      priorProcedure: choice.priorProcedure,
    },
    caseFileId,
    actor,
    legalBasis,
  });
  // The copy of the order is printed by the worker (decision 113, item 4).
  await enqueue(tx, 'case.order.print', { documentId, legalBasis });
  return { ok: true, documentId, envelopeIds, legalBasis };
}
