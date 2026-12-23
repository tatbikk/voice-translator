import 'server-only';
import {
  authorize,
  preliminaryReview,
  seesPreliminaryReview,
  seesRelatedFiles,
  type CaseSnapshot,
  type FilingCheck,
  type ReviewParty,
  type UserSubject,
} from '@mahkama/core';
import type { Prisma } from '@/generated/prisma/client';
import { getEnv } from '../config/env';
import { getDb } from '../db';
import { caseTypeRules, referralRules } from '../rules/store';
import { caseSnapshot } from './snapshot';

// «الفحص الأولي» of a registered file (Phase 3, lot 4c), read from the file's data, each part to whom the
// core gives it:
//   - the checklist (art. 77, the signature of the application, the court fee of art. 619, art. 605): the
//     rapporteur alone (seesPreliminaryReview); the defects of the application and the warning to cure are
//     the court's, not the registry office's (decision 115);
//   - the related files (arts. 179 and 180; decision 64): files of the platform with a party of the same
//     identifier, its spaces and case aside; of each only its number, its court and its status, and a link
//     only to whoever the core lets open it (seesRelatedFiles);
// A warning decides nothing: the warning to cure is the judge's (decision 55).

export interface RelatedFile {
  readonly number: { readonly number: number; readonly code: number; readonly year: number };
  readonly courtName: string;
  readonly status: string;
  /** the other file, when the subject may open it; otherwise null */
  readonly caseFileId: string | null;
}

export interface CaseReview {
  readonly checks: readonly FilingCheck[] | null;
  readonly related: readonly RelatedFile[] | null;
}

/** How many related files are named at most. */
const RELATED_MAX = 20;

const normalized = (id: string | null) => (id ?? '').replace(/\s+/g, '').toUpperCase();

const ADDRESS_FIELDS = { DOMICILE: 'domicile', RESIDENCE: 'residence', REGISTERED_OFFICE: 'registeredOffice', BRANCH: 'branch' } as const;

type Db = Pick<Prisma.TransactionClient, 'caseFile'>;

async function fileOf(db: Db, caseFileId: string) {
  return db.caseFile.findUnique({
    where: { id: caseFileId },
    select: {
      caseType: true,
      subject: true,
      parties: {
        orderBy: { position: 'asc' },
        select: {
          id: true,
          side: true,
          personKind: true,
          quality: true,
          idNumber: true,
          legalForm: true,
          legalRepresentative: true,
          publicEntityKind: true,
          agentName: true,
          agentAddress: true,
          addresses: { where: { supersededAt: null }, select: { kind: true, value: true, source: true } },
        },
      },
      // The application's own claims and fee, never those filed in the course of the case (lot 4ط).
      claims: { where: { briefId: null }, select: { nature: true, amountCents: true } },
      documents: {
        where: { docType: 'APPLICATION' },
        orderBy: { depositedAt: 'asc' },
        select: {
          channel: true,
          sha256: true,
          circles: { where: { status: 'COMPLETED', purpose: 'APPLICATION_FILING' }, select: { documentSha256: true, _count: { select: { signatures: true } } } },
        },
      },
      payments: { where: { purpose: 'COURT_FEE', status: 'SUCCEEDED' }, select: { id: true } },
      fees: { where: { briefId: null }, select: { totalCents: true } },
    },
  });
}

type ReviewedFile = NonNullable<Awaited<ReturnType<typeof fileOf>>>;

async function checksOf(file: ReviewedFile, now: Date): Promise<FilingCheck[]> {
  const parties: ReviewParty[] = file.parties.map((p) => {
    const party: Record<string, unknown> = {
      key: p.id,
      side: p.side,
      personKind: p.personKind,
      quality: p.quality ?? undefined,
      idNumber: p.idNumber ?? undefined,
      legalForm: p.legalForm ?? undefined,
      legalRepresentative: p.legalRepresentative ?? undefined,
      publicEntityKind: p.publicEntityKind ?? undefined,
      email: p.addresses.find((a) => a.kind === 'ELECTRONIC')?.value,
      agent: p.agentName ? { address: p.agentAddress ?? undefined } : undefined,
    };
    for (const a of p.addresses) {
      const field = (ADDRESS_FIELDS as Partial<Record<string, string>>)[a.kind];
      if (field && party[field] === undefined) party[field] = { source: a.source };
    }
    return party as unknown as ReviewParty;
  });
  const claims = file.claims.map((c) => ({ nature: c.nature, amountCents: c.amountCents === null ? null : Number(c.amountCents) }));
  const types = await caseTypeRules(now);
  const caseType = types.types.find((t) => t.code === file.caseType) ?? null;
  const referrals = await referralRules(now);
  const application = file.documents[0];
  const applicationSignature =
    application?.channel === 'PAPER'
      ? 'ON_PAPER'
      : application?.circles.some((c) => c.documentSha256 === application.sha256 && c._count.signatures > 0)
        ? 'SIGNED'
        : 'NOT_SIGNED';
  const courtFee = file.payments.length > 0 ? 'PAID' : file.fees.length > 0 && file.fees.every((f) => f.totalCents === 0n) ? 'NONE_DUE' : 'NOT_PAID';
  return preliminaryReview({ parties, summary: file.subject ?? '', claims, caseType, referrals, applicationSignature, courtFee });
}

export async function reviewOf(caseFileId: string, subject: UserSubject, snapshot: CaseSnapshot, now: Date): Promise<CaseReview> {
  const sees = { checks: seesPreliminaryReview(subject, snapshot), related: seesRelatedFiles(subject, snapshot) };
  if (!sees.checks && !sees.related) return { checks: null, related: null };
  const file = await fileOf(getDb(), caseFileId);
  if (!file) return { checks: null, related: null };
  const checks = sees.checks ? await checksOf(file, now) : null;
  const related = sees.related ? await relatedFiles(caseFileId, file.parties.map((p) => normalized(p.idNumber)).filter((id) => id !== ''), subject, now) : null;
  return { checks, related };
}

/**
 * The checklist alone, read through `db` (the act's transaction, under the file's lock): what the
 * warning to cure needs of «الفحص الأولي», without the related files (review of lot 4d, C-2). Null for
 * whoever the core does not give it.
 */
export async function reviewChecksOf(db: Db, caseFileId: string, subject: UserSubject, snapshot: CaseSnapshot, now: Date): Promise<readonly FilingCheck[] | null> {
  if (!seesPreliminaryReview(subject, snapshot)) return null;
  const file = await fileOf(db, caseFileId);
  return file ? checksOf(file, now) : null;
}

/** The related files of one file, to whom the core gives them (the assignment screen, lot 4c); otherwise none. */
export async function relatedFilesFor(caseFileId: string, subject: UserSubject, snapshot: CaseSnapshot, now: Date): Promise<RelatedFile[]> {
  if (!seesRelatedFiles(subject, snapshot)) return [];
  const parties = await getDb().caseParty.findMany({ where: { caseFileId }, select: { idNumber: true } });
  return relatedFiles(caseFileId, parties.map((p) => normalized(p.idNumber)).filter((id) => id !== ''), subject, now);
}

async function relatedFiles(caseFileId: string, ids: readonly string[], subject: UserSubject, now: Date): Promise<RelatedFile[]> {
  if (ids.length === 0) return [];
  const rows = await getDb().$queryRaw<{ id: string; number: number; code: number; year: number; status: string; courtName: string }[]>`
    SELECT DISTINCT f.id, f.number, f.code, f.year, f.status::text AS status, c.name AS "courtName"
      FROM "CaseParty" p JOIN "CaseFile" f ON f.id = p."caseFileId" JOIN "Court" c ON c.id = f."courtId"
     WHERE f.id <> ${caseFileId}::uuid AND upper(regexp_replace(p."idNumber", '\\s', '', 'g')) = ANY(${[...ids]}::text[])
     ORDER BY f.year DESC, f.number DESC, f.id ASC
     LIMIT ${RELATED_MAX}`;
  const env = getEnv();
  const out: RelatedFile[] = [];
  for (const r of rows) {
    const other = await caseSnapshot(r.id, now);
    const opens = other !== null && authorize(subject, 'case.view', { kind: 'case', snapshot: other }, { mode: env.mode, demoToolsEnabled: env.demoToolsEnabled, now }).allowed;
    out.push({ number: { number: r.number, code: r.code, year: r.year }, courtName: r.courtName, status: r.status, caseFileId: opens ? r.id : null });
  }
  return out;
}
