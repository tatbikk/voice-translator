import 'server-only';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { APPEARANCE_STATUSES, lawArticles, moroccoDay, normalizeSummonsCode, SECURITY_POLICY, stripInvisible, type UserSubject } from '@mahkama/core';
import type { Prisma } from '@/generated/prisma/client';
import { getDb } from '../db';
import { appendEvent, appendStandaloneEvent, eventTransaction, type EventActor } from '../events/append';
import { powerTextSha256 } from '../briefs/text-hash';
import type { ErrorCode } from '../http/responses';
import { createNotification } from '../notifications/service';
import { checkSigningSecret } from '../signature/service';
import { summonsCodeHash } from '../cases/summons';

// «الإدلاء بالنيابة» (decision 100; arts. 102 and 628; Phase 4, lot 4ب). A lawyer who does not know the file names it by
// its court and number, and its party by the summons code printed on the summons or by the identity number the case
// card states; he files the text of his power, signed. The secret is checked, and the attempt counted (the route's
// limit), before the file is looked up: whatever does not match — a file that does not exist, a status that does not
// admit an appearance, a party not named so, a code of another file — has one answer, which tells nothing of the
// file. The representation opens the file to him; the rapporteur, the registry, the other counsel and the party are
// told, by a notification that names the file, never the text of the power.

type Tx = Prisma.TransactionClient;

const caseNumberPart = z.number().int().min(1).max(9_999_999);
export const AppearanceBody = z.strictObject({
  courtId: z.uuid(),
  number: caseNumberPart,
  code: caseNumberPart,
  year: z.number().int().min(1900).max(2999),
  party: z.union([
    z.strictObject({ summonsCode: z.string().min(1).max(64) }),
    z.strictObject({ idNumber: z.string().min(1).max(40) }),
  ]),
  powerText: z.string().transform(stripInvisible).pipe(z.string().trim().min(1).max(SECURITY_POLICY.appearance.powerTextMaxChars)),
  secret: z.string().min(1).max(SECURITY_POLICY.fields.passwordMax),
});
export type AppearanceInput = z.infer<typeof AppearanceBody>;

export type AppearanceOutcome =
  | { readonly ok: true; readonly caseFileId: string; readonly representationId: string; readonly filedAt: Date; readonly textSha256: string }
  | { readonly ok: false; readonly status: number; readonly code: ErrorCode };

/** An identity number as the case card states it, compared without case, spaces or separators. */
export function normalizeIdNumber(value: string): string {
  return stripInvisible(value).toUpperCase().replace(/[\s\-./]/g, '');
}

const NO_MATCH = { ok: false, status: 404, code: 'APPEARANCE_NO_MATCH' } as const;

async function refused(actor: EventActor, reason: 'NO_MATCH' | 'ALREADY_COUNSEL' | 'OPPOSING_COUNSEL' | 'REPRESENTATION_ENDED'): Promise<void> {
  await appendStandaloneEvent({ action: 'case.counsel.appearance-refused', details: { reason }, actor, legalBasis: lawArticles(102, 628) });
}

/** The party the lawyer named, in the file he named: null for whatever does not match. */
async function matchParty(input: AppearanceInput): Promise<{ caseFileId: string; partyId: string } | null> {
  const db = getDb();
  const file = await db.caseFile.findFirst({
    where: { courtId: input.courtId, number: input.number, code: input.code, year: input.year },
    select: { id: true, status: true, parties: { select: { id: true, idNumber: true } } },
  });
  if (!file || !APPEARANCE_STATUSES.includes(file.status)) return null;
  if ('summonsCode' in input.party) {
    const normalized = normalizeSummonsCode(input.party.summonsCode);
    if (!normalized) return null;
    const envelope = await db.envelope.findUnique({ where: { summonsCodeHash: summonsCodeHash(normalized) }, select: { caseFileId: true, partyId: true, purpose: true } });
    if (!envelope || envelope.caseFileId !== file.id || envelope.purpose !== 'SUMMONS') return null;
    return { caseFileId: file.id, partyId: envelope.partyId };
  }
  const wanted = normalizeIdNumber(input.party.idNumber);
  if (wanted === '') return null;
  const matches = file.parties.filter((p) => p.idNumber !== null && normalizeIdNumber(p.idNumber) === wanted);
  return matches.length === 1 && matches[0] ? { caseFileId: file.id, partyId: matches[0].id } : null;
}

/** Whom the appearance is told to: the rapporteur, the registry of the court, the other counsel, the party itself. */
async function recipients(tx: Tx, caseFileId: string, partyId: string, lawyerUserId: string): Promise<string[]> {
  const file = await tx.caseFile.findUniqueOrThrow({
    where: { id: caseFileId },
    select: {
      courtId: true,
      rapporteurUserId: true,
      parties: { select: { id: true, litigantUserId: true, representations: { where: { endedAt: null }, select: { lawyerUserId: true } } } },
    },
  });
  const clerks = await tx.roleAssignment.findMany({
    where: { role: 'CLERK_REGISTRATION', courtId: file.courtId, revokedAt: null, user: { disabledAt: null } },
    select: { userId: true },
  });
  const party = file.parties.find((p) => p.id === partyId);
  const ids = new Set<string>([
    ...(file.rapporteurUserId ? [file.rapporteurUserId] : []),
    ...clerks.map((c) => c.userId),
    ...file.parties.flatMap((p) => p.representations.map((r) => r.lawyerUserId)),
    ...(party?.litigantUserId ? [party.litigantUserId] : []),
  ]);
  ids.delete(lawyerUserId);
  if (ids.size === 0) return [];
  return (await tx.user.findMany({ where: { id: { in: [...ids] }, disabledAt: null }, select: { id: true } })).map((u) => u.id);
}

export async function fileAppearance(subject: UserSubject, actor: EventActor, input: AppearanceInput, now: Date): Promise<AppearanceOutcome> {
  // The secret first: its refusal is the same for a file that exists and one that does not.
  const signing = await checkSigningSecret(subject.userId, input.secret);
  if (signing === 'LOCKED') return { ok: false, status: 423, code: 'SIGNING_LOCKED' };
  if (signing === 'NO_SECRET') return { ok: false, status: 409, code: 'NO_SIGNING_SECRET' };
  if (signing === 'INVALID_SECRET') return { ok: false, status: 422, code: 'SIGNING_SECRET_INVALID' };

  const matched = await matchParty(input);
  if (!matched) {
    await refused(actor, 'NO_MATCH');
    return NO_MATCH;
  }
  const { caseFileId, partyId } = matched;
  const legalBasis = lawArticles(102, 628);
  const outcome = await eventTransaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "CaseFile" WHERE id = ${caseFileId}::uuid FOR UPDATE`;
    // Read again under the lock: the status may have moved, the lawyer may have appeared meanwhile.
    const file = await tx.caseFile.findUniqueOrThrow({ where: { id: caseFileId }, select: { status: true, number: true, code: true, year: true } });
    if (!APPEARANCE_STATUSES.includes(file.status)) return NO_MATCH;
    const already = await tx.representation.count({ where: { partyId, lawyerUserId: subject.userId, endedAt: null } });
    if (already > 0) return { ok: false, status: 409, code: 'ALREADY_COUNSEL' } as const;
    // Counsel of a party never appears for a party of another side of the file (review R4B-1; س74): he would read the
    // briefs of his client's opponent before they are served. He knows the file already, so the answer is his own.
    const parties = await tx.caseParty.findMany({
      where: { caseFileId },
      select: { id: true, side: true, representations: { where: { lawyerUserId: subject.userId, endedAt: null }, select: { id: true } } },
    });
    const side = parties.find((p) => p.id === partyId)?.side;
    if (parties.some((p) => p.side !== side && p.representations.length > 0)) return { ok: false, status: 409, code: 'OPPOSING_COUNSEL' } as const;
    // A representation the rapporteur ended is not taken up again by appearing (review R4B-2; decision 100).
    const ended = await tx.representation.count({ where: { partyId, lawyerUserId: subject.userId, endedByUserId: { not: null } } });
    if (ended > 0) return { ok: false, status: 409, code: 'REPRESENTATION_ENDED' } as const;
    const representationId = randomUUID();
    await tx.representation.create({ data: { id: representationId, partyId, lawyerUserId: subject.userId, startedAt: now } });
    await tx.counselAppearance.create({
      data: {
        id: randomUUID(),
        representationId,
        caseFileId,
        partyId,
        lawyerUserId: subject.userId,
        powerText: input.powerText,
        partyKey: 'summonsCode' in input.party ? 'SUMMONS_CODE' : 'ID_NUMBER',
        filedAt: now,
      },
    });
    await appendEvent(tx, {
      action: 'case.counsel.appeared',
      details: {
        caseFileId,
        partyId,
        representationId,
        partyKey: 'summonsCode' in input.party ? 'SUMMONS_CODE' : 'ID_NUMBER',
        characters: input.powerText.length,
        // F4-07: the text bound to the chained log.
        textSha256: powerTextSha256(input.powerText),
      },
      caseFileId,
      actor,
      legalBasis,
    });
    const number = `${String(file.number)}/${String(file.code)}/${String(file.year)}`;
    for (const userId of await recipients(tx, caseFileId, partyId, subject.userId)) {
      await createNotification(tx, {
        userId,
        kind: 'INFORMATION',
        templateKey: 'notifications.case.counsel-appeared',
        params: { number, day: moroccoDay(now) },
        targetPath: `/cases/${caseFileId}`,
        caseFileId,
      });
    }
    return { ok: true, caseFileId, representationId, filedAt: now, textSha256: powerTextSha256(input.powerText) } as const;
  });
  if (!outcome.ok && outcome.code === 'ALREADY_COUNSEL') await refused(actor, 'ALREADY_COUNSEL');
  if (!outcome.ok && outcome.code === 'OPPOSING_COUNSEL') await refused(actor, 'OPPOSING_COUNSEL');
  if (!outcome.ok && outcome.code === 'REPRESENTATION_ENDED') await refused(actor, 'REPRESENTATION_ENDED');
  if (!outcome.ok && outcome.code === 'APPEARANCE_NO_MATCH') await refused(actor, 'NO_MATCH');
  return outcome;
}
