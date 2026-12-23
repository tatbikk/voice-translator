import 'server-only';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { authorize, followsHearing, formatCaseNumber, formatMoroccoDate, formatMoroccoTime, SECURITY_POLICY, type AttendanceEntry, type HearingOutcome, type HearingSnapshot, type PartySide, type RoleCode, type UserSubject } from '@mahkama/core';
import type { Prisma } from '@/generated/prisma/client';
import { clock } from '../clock';
import { getEnv } from '../config/env';
import { getDb } from '../db';
import { sha256Hex } from '../documents/service';
import { appendEvent, appendStandaloneEvent, eventTransaction, type EventActor } from '../events/append';
import { basisOf } from '../events/basis';
import { createNotification } from '../notifications/service';
import { signatureProvider } from '../signature/provider';
import { checkSigningSecret } from '../signature/service';
import { lockedHearing, type HearingActOutcome } from './acts';

// «سجل الجلسة» (Phase 5, lot 5ج; arts. 91 and 112; decision 164; س143): once the hearing is closed and the minutes of each file decided on in it are
// signed by both, a register made by rules from the decisions, never written by hand: for each file, in the order of the roll, its
// parties and how they attended, what was decided, where it goes, and the hash of its minutes. Its clerk signs it, which fixes its
// text, then its president, on the same hash. It is no document of a file: its signatures are kept with it, by the same provider.

type Tx = Prisma.TransactionClient;
export const REGISTER_ACT = 'hearing.register.sign';
/** The hash is of the text its signer read (review R5C-3): as its page made it for the clerk, as the clerk fixed it for the president. */
export const RegisterBody = z.strictObject({ sha256: z.string().regex(/^[0-9a-f]{64}$/), secret: z.string().min(1).max(SECURITY_POLICY.fields.passwordMax).optional() });

export interface RegisterEntry {
  readonly caseFileId: string;
  readonly number: string;
  readonly parties: readonly { readonly name: string; readonly side: PartySide; readonly state: AttendanceEntry['state'] }[];
  readonly outcome: HearingOutcome;
  readonly reasonCode: string | null;
  /** the hearing it goes to, or that pronounces its judgment */
  readonly nextAt: string | null;
  readonly minutesSha256: string;
}
interface RegisterContent {
  readonly hearingId: string;
  readonly startsAt: string;
  readonly openedAt: string;
  readonly heldAt: string;
  readonly entries: readonly RegisterEntry[];
}

const refuse = (status: number, code: Extract<HearingActOutcome<object>, { ok: false }>['code']) => ({ ok: false, status, code }) as const;

const registerHash = (content: string): string => sha256Hex(new TextEncoder().encode(content));

/** Made from the rows of a hearing closed; null while the minutes of one of its files are not signed by both. */
async function contentOf(tx: Pick<Tx, 'hearingListing'>, hearing: HearingSnapshot): Promise<RegisterContent | null> {
  const listings = await tx.hearingListing.findMany({
    where: { hearingId: hearing.hearingId, decision: { isNot: null } },
    orderBy: [{ listedAt: { sort: 'asc', nulls: 'first' } }, { id: 'asc' }],
    select: {
      caseFileId: true,
      decision: { select: { kind: true, reasonCode: true, toHearing: { select: { startsAt: true } }, attendance: { select: { parties: true } } } },
      minutes: { where: { position: 0, signedAt: { not: null } }, select: { document: { select: { sha256: true } } } },
      caseFile: { select: { number: true, code: true, year: true, parties: { orderBy: { position: 'asc' }, select: { id: true, displayName: true, side: true } } } },
    },
  });
  const entries: RegisterEntry[] = [];
  for (const l of listings) {
    const minutesSha256 = l.minutes[0]?.document?.sha256;
    if (!l.decision || minutesSha256 === undefined) return null;
    const attended = (l.decision.attendance?.parties ?? []) as unknown as AttendanceEntry[];
    entries.push({
      caseFileId: l.caseFileId,
      number: formatCaseNumber(l.caseFile),
      parties: l.caseFile.parties.map((p) => ({ name: p.displayName, side: p.side, state: attended.find((e) => e.partyId === p.id)?.state ?? 'ABSENT' })),
      outcome: l.decision.kind as HearingOutcome,
      reasonCode: l.decision.reasonCode,
      nextAt: l.decision.toHearing?.startsAt.toISOString() ?? null,
      minutesSha256,
    });
  }
  const at = (d: Date | null) => d?.toISOString() ?? '';
  return { hearingId: hearing.hearingId, startsAt: hearing.startsAt.toISOString(), openedAt: at(hearing.openedAt), heldAt: at(hearing.heldAt), entries };
}

/** «توقيع سجل الجلسة»: the clerk's signature makes and fixes it, the president's completes it. */
export async function signRegister(input: { hearingId: string; subject: UserSubject; actor: EventActor; sha256: string; secret: string | undefined }): Promise<HearingActOutcome<{ readonly position: number }>> {
  const { hearingId, subject, actor, sha256, secret } = input;
  const checked = secret ? await checkSigningSecret(subject.userId, secret) : 'INVALID_SECRET';
  if (checked !== 'OK') {
    const refusal = checked === 'LOCKED' ? refuse(423, 'SIGNING_LOCKED') : checked === 'NO_SECRET' ? refuse(409, 'NO_SIGNING_SECRET') : refuse(422, 'SIGNING_SECRET_INVALID');
    // As an act of a file refused for its secret (review R5C-5).
    await appendStandaloneEvent({ action: 'hearing.register.refused', details: { hearingId, reason: refusal.code }, actor });
    return refusal;
  }
  const now = clock.now();
  return eventTransaction(async (tx) => {
    const hearing = await lockedHearing(tx, hearingId, subject, REGISTER_ACT, now);
    if ('code' in hearing) return refuse(hearing.status, hearing.status === 409 ? 'REGISTER_NOT_NOW' : hearing.code);
    let register = await tx.hearingRegister.findUnique({ where: { hearingId }, select: { id: true, sha256: true } });
    if (!register) {
      const made = await contentOf(tx, hearing);
      if (made === null) return refuse(409, 'HEARING_MINUTES_PENDING');
      const content = JSON.stringify(made);
      register = { id: randomUUID(), sha256: registerHash(content) };
      if (register.sha256 === sha256) await tx.hearingRegister.create({ data: { ...register, hearingId, content, recordedAt: now } });
    }
    if (register.sha256 !== sha256) return refuse(409, 'REGISTER_CHANGED');
    const position = hearing.registerSignatures ?? 0;
    const record = await signatureProvider().sign({ documentSha256: register.sha256, signerUserId: subject.userId, signerRole: subject.role, circleId: register.id, position, at: now });
    await tx.hearingRegisterSignature.create({
      data: {
        id: randomUUID(),
        registerId: register.id,
        position,
        signerUserId: subject.userId,
        signerRoleAssignmentId: subject.roleAssignmentId,
        signerRole: subject.role,
        documentSha256: record.documentSha256,
        signedAt: record.signedAt,
        provider: record.simulated ? 'SIMULATED' : 'QUALIFIED',
        providerRef: record.providerRef,
      },
    });
    await appendEvent(tx, { action: 'hearing.register.signed', details: { hearingId, registerId: register.id, position, sha256: register.sha256 }, actor, legalBasis: basisOf(REGISTER_ACT, now, { kind: 'hearing', snapshot: hearing }) });
    const president = hearing.composition?.presidentUserId;
    if (position === 0 && president) {
      await createNotification(tx, { userId: president, kind: 'INFORMATION', templateKey: 'notifications.hearing.register-to-sign', params: { date: formatMoroccoDate(hearing.startsAt), time: formatMoroccoTime(hearing.startsAt) }, targetPath: `/court/hearings/${hearingId}` });
    }
    return { ok: true as const, position };
  });
}

export interface RegisterView {
  readonly sha256: string;
  readonly entries: readonly RegisterEntry[];
  readonly signatures: readonly { readonly userId: string; readonly name: string; readonly role: RoleCode; readonly at: Date; readonly simulated: boolean; readonly valid: boolean }[];
}

/** The register as it was signed, for whoever follows the hearing; null before its clerk signed it. */
export async function registerOf(subject: UserSubject, hearing: HearingSnapshot): Promise<RegisterView | null> {
  // The page asked the core already; whoever does not follow the hearing reads nothing here either.
  if (!followsHearing(subject, hearing)) throw new Error('registerOf: the subject does not follow the hearing');
  const row = await getDb().hearingRegister.findUnique({ where: { hearingId: hearing.hearingId }, include: { signatures: { orderBy: { position: 'asc' }, include: { signer: { select: { fullName: true } } } } } });
  if (!row) return null;
  const current = registerHash(row.content);
  const signatures = await Promise.all(
    row.signatures.map(async (s) => ({
      userId: s.signerUserId,
      name: s.signer.fullName,
      role: s.signerRole as RoleCode,
      at: s.signedAt,
      simulated: s.provider === 'SIMULATED',
      valid: (await signatureProvider().verify({ documentSha256: s.documentSha256, providerRef: s.providerRef, signedAt: s.signedAt, signerUserId: s.signerUserId, signerRole: s.signerRole, circleId: row.id, position: s.position }, current)) === 'VALID',
    })),
  );
  return { sha256: row.sha256, entries: (JSON.parse(row.content) as RegisterContent).entries, signatures };
}

/** The register as its clerk is about to sign it, made of the rows as they stand; null while minutes are missing, or once it is fixed. */
export async function registerPreview(hearing: HearingSnapshot): Promise<Pick<RegisterView, 'sha256' | 'entries'> | null> {
  if (hearing.heldAt === null || (hearing.registerSignatures ?? 0) > 0) return null;
  const made = await contentOf(getDb(), hearing);
  return made && { sha256: registerHash(JSON.stringify(made)), entries: made.entries };
}

/** Whether the subject may sign the register of the hearing now, its minutes signed: the button its page shows him. */
export function maySignRegister(subject: UserSubject, hearing: HearingSnapshot, now: Date): boolean {
  const env = getEnv();
  return authorize(subject, REGISTER_ACT, { kind: 'hearing', snapshot: hearing }, { mode: env.mode, demoToolsEnabled: env.demoToolsEnabled, now }).allowed;
}

/** The files of a hearing decided on whose minutes are not signed by both: what the register waits for. */
export async function minutesPending(hearingId: string): Promise<number> {
  return getDb().hearingListing.count({ where: { hearingId, decision: { isNot: null }, minutes: { none: { position: 0, signedAt: { not: null } } } } });
}
