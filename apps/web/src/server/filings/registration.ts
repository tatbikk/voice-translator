import 'server-only';
import { randomUUID } from 'node:crypto';
import {
  addressWithinDistrict,
  claimPlaintiffs,
  filesForHimself,
  filingReady,
  lawArticles,
  moroccoDay,
  referralsFor,
  SECURITY_POLICY,
  shownForKind,
  type CardAddress,
  type CardParty,
  type CaseTypeRule,
  type DistrictRuleSet,
  type LegalBasis,
  type Referral,
  type ReferralRuleSet,
  type RoleCode,
  type Specialty,
} from '@mahkama/core';
import type { FilingSignature, Prisma } from '@/generated/prisma/client';
import { USABLE_ROLE } from '../accounts/usable';
import { clock } from '../clock';
import { getEnv } from '../config/env';
import { getDb } from '../db';
import { createCaseDocument, sha256Hex } from '../documents/service';
import { documentStore } from '../documents/store';
import { appendEvent, appendStandaloneEvent, eventTransaction, type EventActor } from '../events/append';
import { basisOf } from '../events/basis';
import type { ErrorCode } from '../http/responses';
import { enqueue } from '../jobs/queue';
import { log, errorFields } from '../log';
import type { StopCheck } from '../jobs/stop';
import { createNotification } from '../notifications/service';
import { districtRules, referralRules, ruleSetId } from '../rules/store';
import { completeCircleFromPriorSignature } from '../signature/service';
import { signatureProvider } from '../signature/provider';
import { caseTypeOf, checksOf, coveringIntent, draftFiler, loadDraft, parseCard, standingSignature, withLitigantIdentity, type DraftWithParts } from './drafts';

// The registration of a file (study, «المرحلة الثانية»: «في اللحظة التي يكتمل
// فيها الإيداع والأداء، يقيد النظام القضية في السجل الإلكتروني ويمنحها رقما»;
// decisions 53 and 58, amended by decision 120). Under the draft's lock, the
// platform checks again that the draft is open, gives the next number of the
// court's register for the year and the national identifier, creates the file at
// «مقيد» with its parties, claims, documents, fee and payment, decides and
// records the referrals (even when none is due), informs whoever must be
// informed, and asks the worker for «وصل الإيداع». Its pieces serve every path
// that registers:
//   - on paper, the clerk's «المصادقة على البطاقة وتسليم الوصل» after the counter
//     payment (decisions 59 and 60): submitDraft;
//   - on the electronic channel, the payment that succeeds, in the transaction
//     that records it (payments/service.ts), the lawyer having signed before; the
//     signature of a draft already paid (filings/signing.ts); and the worker's
//     sweep of the drafts paid and signed that were not registered (below). The
//     file's circle is built from the lawyer's earlier signature, whose provider
//     reference was verified first (memo row 33), and «شهادة توقيع» is asked for.
// Nothing slow runs inside the transaction: the store, the rule tables and the
// provider are read before it.

type Tx = Prisma.TransactionClient;

/** A file registered: its number in the court's register for the year, its code and its national identifier. */
export interface Registered {
  readonly caseFileId: string;
  readonly number: number;
  readonly code: number;
  readonly year: number;
  readonly nationalRef: string;
}

export type Refusal = { readonly ok: false; readonly status: number; readonly code: ErrorCode };
export type SubmitOutcome = ({ readonly ok: true } & Registered) | Refusal;

export async function refusedFiling(draftId: string, actor: EventActor | null, status: number, code: ErrorCode): Promise<Refusal> {
  await appendStandaloneEvent({ action: 'filing.refused', details: { draftId, reason: code }, actor });
  return { ok: false, status, code };
}

/** The next number of the court's register for the year: one row per court and year, under lock. */
async function nextNumber(tx: Tx, courtId: string, year: number): Promise<number> {
  const rows = await tx.$queryRaw<{ n: number | bigint }[]>`
    INSERT INTO "CaseSequence" ("courtId", "year", "lastNumber")
    VALUES (${courtId}::uuid, ${year}, COALESCE((SELECT MAX("number") FROM "CaseFile" WHERE "courtId" = ${courtId}::uuid AND "year" = ${year}), 0) + 1)
    ON CONFLICT ("courtId", "year") DO UPDATE
      SET "lastNumber" = GREATEST("CaseSequence"."lastNumber", COALESCE((SELECT MAX("number") FROM "CaseFile" WHERE "courtId" = ${courtId}::uuid AND "year" = ${year}), 0)) + 1
    RETURNING "lastNumber" AS n`;
  const n = rows[0]?.n;
  if (n === undefined) throw new Error('register: no number');
  return Number(n);
}

/** «المعرف الوطني الموحد» (س35): prefix, year, court, number; never the case-type code. */
export function nationalRefOf(mode: 'demo' | 'production', year: number, courtCode: string, number: number): string {
  const court = courtCode.toUpperCase().replace(/^DEMO-/, '').replace(/[^A-Z0-9-]/g, '');
  return `${mode === 'demo' ? 'DEMO' : 'MA'}-${String(year)}-${court}-${String(number).padStart(6, '0')}`;
}

const DOC_TYPES = { APPLICATION_COPY: 'APPLICATION', APPLICATION_ORIGINAL: 'APPLICATION_SOURCE', EXHIBIT: 'EXHIBIT', PAYMENT_RECEIPT: 'PAYMENT_RECEIPT' } as const;

/**
 * The application as uploaded in Word is kept as filed, with its tracked changes, comments and author, for its
 * depositor and the court only; the fixed copy is the application served on the opponent (independent review IR-06,
 * decision 71). Every other document joins the file at the file's visibility.
 */
const VISIBILITY = { APPLICATION_COPY: 'CASE', APPLICATION_ORIGINAL: 'DEPOSITOR_AND_COURT', EXHIBIT: 'CASE', PAYMENT_RECEIPT: 'CASE' } as const;

/** Whether an address of the card lies within the district of the file's court (independent review IR-08). */
type WithinDistrict = (address: CardAddress) => boolean | null;

/**
 * The addresses of a party with their kind and source, each place with its locality or,
 * outside the Kingdom, its country, and whether it lies within the court's district
 * (arts. 77, 88 and 89): a residence stays a residence (G012).
 */
function addressesOf(party: CardParty, now: Date, within: WithinDistrict): Prisma.PartyAddressCreateWithoutPartyInput[] {
  const out: Prisma.PartyAddressCreateWithoutPartyInput[] = [];
  const place = (kind: 'DOMICILE' | 'RESIDENCE' | 'REGISTERED_OFFICE' | 'BRANCH', address: CardAddress | undefined) => {
    if (!address?.value) return;
    out.push({
      kind,
      value: address.value,
      source: address.source,
      locality: address.locality ?? null,
      country: address.country ?? null,
      withinCourtDistrict: within(address),
      validFrom: now,
    });
  };
  const contact = (kind: 'ELECTRONIC' | 'PHONE', value: string | undefined) => {
    if (value) out.push({ kind, value, source: 'DECLARED', validFrom: now });
  };
  place('DOMICILE', party.domicile);
  place('RESIDENCE', party.residence);
  place('REGISTERED_OFFICE', party.registeredOffice);
  place('BRANCH', party.branch);
  contact('ELECTRONIC', party.email);
  contact('PHONE', party.phone);
  return out;
}

function subjectOf(summary: string): string | null {
  const text = summary.replace(/\s+/g, ' ').trim();
  if (!text) return null;
  if (text.length <= 140) return text;
  const cut = text.slice(0, 140);
  const space = cut.lastIndexOf(' ');
  return `${(space > 80 ? cut.slice(0, space) : cut).trim()}…`;
}

/** The articles the referral review applies, read from the rule set itself (arts. 18, 20 and 101 today). */
export function referralArticles(rules: ReferralRuleSet): LegalBasis {
  return lawArticles(...[...new Set([rules.prosecution.principalParty.article, rules.prosecution.communication.article, rules.royalCommissioner.article])].sort((a, b) => a - b));
}

/** The grounds of the referrals as the event records them (one code, «NONE» when none is due). */
export const groundsText = (referrals: readonly Referral[]) =>
  referrals.length === 0 ? 'NONE' : referrals.map((r) => [r.target, r.ground, r.article, r.item ?? 0].join('/')).join(':');


// ---------------------------------------------------------------------------
// What registration reads before its transaction

/** What a registration rests on, read outside any lock: the copy, the court, the case type, the rule tables in force. */
export interface Prepared {
  readonly copy: { readonly id: string; readonly sha256: string };
  readonly caseTypeCode: string;
  readonly caseType: CaseTypeRule;
  readonly rules: ReferralRuleSet;
  readonly districts: DistrictRuleSet;
  readonly court: { readonly id: string; readonly code: string; readonly specialty: Specialty };
  readonly referralRuleSetId: string;
  /** every event of the filing and the registration carries the basis of «التوقيع والإيداع» (IR-12, decision 74) */
  readonly legalBasis: LegalBasis;
  readonly year: number;
}

/**
 * The reads of a registration, before its transaction: the copy is there and its bytes in the store
 * still have its hash (memo row 20), the case type and the rule tables in force, the court.
 */
export async function prepareRegistration(draft: DraftWithParts, now: Date): Promise<{ readonly ok: true; readonly prepared: Prepared } | (Refusal & { readonly missing?: true })> {
  const incomplete: Refusal = { ok: false, status: 409, code: 'DRAFT_INCOMPLETE' };
  const copy = draft.documents.find((d) => d.kind === 'APPLICATION_COPY');
  if (!copy || !draft.courtId || !draft.caseType) return incomplete;
  const stored = await documentStore().get(copy.storageKey);
  // A copy the store does not return is refused as changed, but may come back: the sweep tries again
  // rather than record a failure (review F3). Bytes that no longer have the hash are a lasting change.
  if (!stored) return { ok: false, status: 409, code: 'DOCUMENT_CHANGED', missing: true };
  if (sha256Hex(stored) !== copy.sha256) return { ok: false, status: 409, code: 'DOCUMENT_CHANGED' };
  const card = parseCard(draft.card);
  if (card.parties.length === 0) return incomplete;
  const [caseType, rules, districts, court] = await Promise.all([
    caseTypeOf(draft.caseType, now),
    referralRules(now),
    districtRules(now),
    getDb().court.findUniqueOrThrow({ where: { id: draft.courtId }, select: { id: true, code: true, specialty: true } }),
  ]);
  if (!caseType) return incomplete;
  return {
    ok: true,
    prepared: {
      copy: { id: copy.id, sha256: copy.sha256 },
      caseTypeCode: draft.caseType,
      caseType,
      rules,
      districts,
      court,
      referralRuleSetId: await ruleSetId('REFERRALS', rules.version),
      legalBasis: basisOf('filing.draft.submit', now),
      year: Number(moroccoDay(now).slice(0, 4)),
    },
  };
}

/**
 * The signature standing for the draft, verified with its provider against the copy it signed (memo
 * row 33): who signed, with which role, for which circle and when, read from the row, never from the
 * reference. Outside any transaction: a qualified provider answers over the network.
 */
export async function verifiedSignature(draft: DraftWithParts): Promise<FilingSignature | null> {
  const standing = standingSignature(draft);
  if (!standing) return null;
  const status = await signatureProvider().verify(
    {
      documentSha256: standing.documentSha256,
      providerRef: standing.providerRef,
      signedAt: standing.signedAt,
      signerUserId: standing.signerUserId,
      signerRole: standing.signerRole,
      circleId: standing.circleId,
      position: 0,
    },
    draft.documents.find((d) => d.id === standing.filingDocumentId)?.sha256 ?? '0'.repeat(64),
  );
  return status === 'VALID' ? standing : null;
}

/** The same signature row, field for field, as the one verified before the transaction. */
const sameSignature = (a: FilingSignature, b: FilingSignature) =>
  a.id === b.id &&
  a.circleId === b.circleId &&
  a.providerRef === b.providerRef &&
  a.signedAt.getTime() === b.signedAt.getTime() &&
  a.signerUserId === b.signerUserId &&
  a.signerRoleAssignmentId === b.signerRoleAssignmentId &&
  a.signerRole === b.signerRole &&
  a.documentSha256 === b.documentSha256 &&
  a.bindingDigest === b.bindingDigest &&
  (a.eServiceAcceptedAt?.getTime() ?? null) === (b.eServiceAcceptedAt?.getTime() ?? null);

/** What stops a registration, read again under the draft's lock. */
export type Blocker = 'ALREADY_FILED' | 'UNSIGNED' | 'DRAFT_CHANGED' | 'DOCUMENT_CHANGED' | 'DRAFT_INCOMPLETE';

/**
 * Everything the file is built from, read again under the draft's lock (review P2-A-01): still open;
 * on the electronic channel, the signature verified before the transaction still stands, unchanged, by
 * the draft's owner whose role is still in force; the court and the case type the number and the
 * referrals rest on; the copy; the checks; the bailiff still one of the court's district (art. 87,
 * review P2-S-08); on paper, the lawyer the clerk picked still on the roster (fix review L1).
 */
export async function registrationBlocker(tx: Tx, fresh: DraftWithParts, prepared: Prepared, now: Date, signature: FilingSignature | null): Promise<Blocker | null> {
  if (fresh.status !== 'DRAFT') return 'ALREADY_FILED';
  if (signature) {
    const standing = standingSignature(fresh);
    // Signed by the draft's owner under the role that opened it (decision 120; memo row 36).
    if (!standing || !sameSignature(standing, signature) || standing.signerUserId !== fresh.ownerUserId || standing.signerRoleAssignmentId !== fresh.ownerRoleAssignmentId) return 'UNSIGNED';
    const litigant = filesForHimself(standing.signerRole);
    const signer = await tx.roleAssignment.findFirst({
      where: {
        id: standing.signerRoleAssignmentId,
        userId: standing.signerUserId,
        role: standing.signerRole as RoleCode,
        // A signer who no longer practises registers nothing (شطر 5ب, decision 130).
        ...USABLE_ROLE,
        // A litigant whose identity is no longer verified registers nothing (memo row 38).
        ...(litigant ? { verificationStatus: { not: 'UNVERIFIED' as const } } : {}),
      },
      select: { id: true },
    });
    if (!signer) return 'UNSIGNED';
    // A litigant's signature carries his declaration of art. 627, or it registers nothing (memo row 39).
    if (litigant && standing.eServiceAcceptedAt === null) return 'UNSIGNED';
  }
  if (fresh.courtId !== prepared.court.id || fresh.caseType !== prepared.caseTypeCode) return 'DRAFT_CHANGED';
  const freshCopy = fresh.documents.find((d) => d.kind === 'APPLICATION_COPY');
  if (!freshCopy || freshCopy.id !== prepared.copy.id || freshCopy.sha256 !== prepared.copy.sha256) return 'DOCUMENT_CHANGED';
  if (!filingReady(await checksOf(fresh, now))) return 'DRAFT_INCOMPLETE';
  if (fresh.designatedBailiffUserId) {
    const bailiff = await tx.roleAssignment.findFirst({
      where: { userId: fresh.designatedBailiffUserId, role: 'BAILIFF', courtId: fresh.courtId, revokedAt: null, user: { disabledAt: null } },
      select: { id: true },
    });
    if (!bailiff) return 'DRAFT_CHANGED';
  }
  if (fresh.channel === 'PAPER' && fresh.paperLawyerUserId) {
    const lawyer = await tx.roleAssignment.findFirst({
      where: { ...USABLE_ROLE, userId: fresh.paperLawyerUserId, role: 'LAWYER' },
      select: { id: true },
    });
    if (!lawyer) return 'DRAFT_CHANGED';
  }
  return null;
}

// ---------------------------------------------------------------------------
// The registration itself

/**
 * Registers the draft, inside the caller's transaction, which holds the draft's lock and found no
 * blocker: the number, the file at «مقيد», its parties, claims and documents, on the electronic channel
 * the circle built from the lawyer's earlier signature and «شهادة توقيع», the money linked to the file,
 * the referrals, the events, the notifications and «وصل الإيداع». A failure rolls the whole transaction
 * back: no number is consumed.
 */
export async function registerInTransaction(
  tx: Tx,
  input: {
    readonly fresh: DraftWithParts;
    readonly prepared: Prepared;
    /** the successful payment of the fee, and the digest it was paid on */
    readonly payment: { readonly id: string; readonly inputsDigest: string };
    /** the lawyer's signature the file's circle is built from (electronic channel) */
    readonly signature: FilingSignature | null;
    /** the person whose act registers; none when the platform's sweep does */
    readonly actor: EventActor | null;
    readonly now: Date;
  },
): Promise<Registered> {
  const { fresh, prepared, payment, signature, actor, now } = input;
  const { court, rules, districts, legalBasis, year } = prepared;
  const draftId = fresh.id;
  const env = getEnv();
  // A litigant who files for himself (decision 120, lot 3): his plaintiff carries the name and the identity
  // number of his account, written again here from the account (memo row 35), and no lawyer acts.
  const owner = await draftFiler(fresh, tx);
  const litigant = owner?.kind === 'LITIGANT' ? owner : null;
  const freshCard = withLitigantIdentity(parseCard(fresh.card), litigant);
  const within: WithinDistrict = (address) => addressWithinDistrict({ districts, courtCode: court.code, address });
  const referrals = referralsFor({ courtSpecialty: court.specialty, caseType: prepared.caseType, parties: freshCard.parties, rules });

  // The register: the next number, the national identifier (decision 53).
  const number = await nextNumber(tx, court.id, year);
  const code = Number(fresh.caseType);
  const nationalRef = nationalRefOf(env.mode, year, court.code, number);
  const caseFileId = randomUUID();
  const prosecution = referrals.some((r) => r.target === 'PROSECUTION');
  const commissioner = referrals.some((r) => r.target === 'ROYAL_COMMISSIONER');
  const paperLawyer = fresh.channel === 'PAPER' ? fresh.paperLawyerUserId : null;
  // The lawyer who acts for the plaintiffs: the electronic filer when he is a lawyer, never a litigant
  // filing for himself, who is not his own counsel (memo row 37); on paper, the lawyer the clerk picked.
  const filer = fresh.channel === 'ELECTRONIC' ? (litigant ? null : fresh.ownerUserId) : paperLawyer;
  const marksCounsel = freshCard.parties.some((p) => p.side === 'PLAINTIFF' && p.representedByFiler === true);
  await tx.caseFile.create({
    data: {
      id: caseFileId,
      nationalRef,
      courtId: court.id,
      number,
      code,
      year,
      status: 'REGISTERED',
      isDemo: env.mode === 'demo',
      createdAt: now,
      kind: 'FIRST_INSTANCE',
      caseType: fresh.caseType,
      subject: subjectOf(freshCard.summary),
      procedure: fresh.procedure,
      registeredAt: now,
      referredToProsecutionAt: prosecution ? now : null,
      referredToCommissionerAt: commissioner ? now : null,
      filingChannel: fresh.channel,
      filedByUserId: fresh.ownerUserId,
      designatedBailiffUserId: fresh.designatedBailiffUserId,
    },
  });

  // The parties with their quality, their addresses with their source and place, counsel, the claims.
  // Each party with what the card shows for its kind of person only: an address, a legal form or a
  // number a draft kept hidden is not registered (review of IR-08).
  const partyIds = new Map<string, string>();
  for (const [position, party] of freshCard.parties.map(shownForKind).entries()) {
    const id = randomUUID();
    partyIds.set(party.key, id);
    // The litigant's own party is linked to his account, with his acceptance of electronic service made
    // when he signed, and the account's e-mail and phone, the ones his declaration names (art. 627; memo
    // rows 37 and 39), taken from the card he signed, which carries them from his account: what is
    // registered for him is what he signed, never a value the card left out (NEW-2).
    const self = litigant !== null && party.side === 'PLAINTIFF' && party.representedByFiler === true;
    const addresses = self
      ? addressesOf(party, now, within).map((a) => (a.kind === 'ELECTRONIC' || a.kind === 'PHONE' ? { ...a, source: 'PLATFORM' as const } : a))
      : addressesOf(party, now, within);
    await tx.caseParty.create({
      data: {
        id,
        caseFileId,
        side: party.side,
        personKind: party.personKind,
        displayName: party.name,
        quality: party.quality ?? null,
        legalForm: party.legalForm ?? null,
        legalRepresentative: party.legalRepresentative ?? null,
        idNumber: party.idNumber ?? null,
        publicEntityKind: party.publicEntityKind ?? null,
        capacityStatus: party.capacityStatus ?? null,
        agentName: party.agent?.name ?? null,
        agentAddress: party.agent?.address ?? null,
        position: position + 1,
        ...(self ? { litigantUserId: litigant.userId, eServiceAcceptedAt: signature?.eServiceAcceptedAt ?? null } : {}),
        addresses: { create: addresses },
      },
    });
    // Counsel of the filing is a plaintiff's only (review P2-S-02; the card's schema refuses it on another side).
    // On the electronic channel the filing lawyer acts for the plaintiffs the card marks: one at least,
    // which the check before signature, read again under the lock, holds (decision 67).
    // On paper, the lawyer the clerk picked from the roster acts for the plaintiffs the card marks,
    // or for every plaintiff when it marks none (decision 59).
    if (filer && party.side === 'PLAINTIFF' && (party.representedByFiler === true || (paperLawyer !== null && !marksCounsel))) {
      await tx.representation.create({ data: { partyId: id, lawyerUserId: filer, startedAt: now } });
    }
  }
  // The party who deposits the application. On the electronic channel, the first plaintiff the filing
  // lawyer acts for: he signs the application as that plaintiff's lawyer (decision 67), and a plaintiff
  // he unticked has counsel of his own. On paper, the first plaintiff of the card.
  const plaintiffs = freshCard.parties.filter((p) => p.side === 'PLAINTIFF');
  const depositing = fresh.channel === 'ELECTRONIC' ? plaintiffs.find((p) => p.representedByFiler === true) : plaintiffs[0];
  const plaintiffId = (depositing && partyIds.get(depositing.key)) ?? null;
  // Each claim with the plaintiffs who make it: those the card names, or every plaintiff, jointly
  // (independent review IR-25, decision 92). partyId keeps the one plaintiff of a claim made by one,
  // for the version still running (expand, then contract).
  for (const claim of freshCard.claims) {
    const makers = claimPlaintiffs(freshCard, claim).map((key) => partyIds.get(key)).filter((id): id is string => id !== undefined);
    await tx.claim.create({
      data: {
        caseFileId,
        partyId: makers.length === 1 ? (makers[0] ?? null) : null,
        category: 'PRINCIPAL',
        nature: claim.nature,
        amountCents: claim.amountCents === null ? null : BigInt(claim.amountCents),
        basis: claim.description ?? null,
        filedAt: now,
        claimants: { create: makers.map((partyId) => ({ partyId })) },
      },
    });
  }

  // The documents join the file under the same stored objects.
  let applicationDocumentId: string | null = null;
  let receiptDocumentId: string | null = null;
  let applicationSha: string | null = null;
  for (const doc of fresh.documents) {
    const documentId = randomUUID();
    const docType = DOC_TYPES[doc.kind];
    await createCaseDocument(
      tx,
      {
        id: documentId,
        caseFileId,
        storageKey: doc.storageKey,
        sha256: doc.sha256,
        byteSize: doc.byteSize,
        mediaType: doc.mediaType,
        docType,
        title: doc.title,
        declaredNature: doc.declaredNature,
        channel: fresh.channel,
        paperOriginalLocation: doc.paperOriginalLocation,
        pageCount: doc.pageCount,
        depositedByUserId: fresh.ownerUserId,
        depositedByPartyId: plaintiffId,
        depositedAt: doc.uploadedAt,
        generated: doc.generated,
        simulated: doc.kind === 'PAYMENT_RECEIPT',
        visibility: VISIBILITY[doc.kind],
      },
      { actor, legalBasis },
    );
    await tx.filingDocument.update({ where: { id: doc.id }, data: { documentId } });
    if (doc.kind === 'APPLICATION_COPY') {
      applicationDocumentId = documentId;
      applicationSha = doc.sha256;
      const paragraphs = Array.isArray(fresh.applicationParagraphs) ? fresh.applicationParagraphs.filter((p): p is string => typeof p === 'string') : [];
      if (doc.generated && paragraphs.length > 0) {
        await tx.documentParagraph.createMany({ data: paragraphs.map((text, i) => ({ documentId, position: i + 1, text })) });
      }
    }
    if (doc.kind === 'PAYMENT_RECEIPT') receiptDocumentId = documentId;
  }
  if (!applicationDocumentId || !applicationSha) throw new Error('registration: no application copy');

  // The signature of the electronic application (art. 76), made by the lawyer before the fee (decision 120):
  // the file's circle is built from it, with the circle, the signer and the time the provider signed, and
  // «شهادة توقيع» the worker prints beside it carries them (decision 72).
  if (fresh.channel === 'ELECTRONIC') {
    if (!signature || signature.documentSha256 !== applicationSha) throw new Error('registration: no signature of the copy');
    await completeCircleFromPriorSignature(tx, {
      documentId: applicationDocumentId,
      caseFileId,
      purpose: 'APPLICATION_FILING',
      prior: {
        circleId: signature.circleId,
        signerUserId: signature.signerUserId,
        signerRoleAssignmentId: signature.signerRoleAssignmentId,
        signerRole: signature.signerRole as RoleCode,
        documentSha256: signature.documentSha256,
        signedAt: signature.signedAt,
        provider: signature.provider,
        providerRef: signature.providerRef,
      },
      actor,
      legalBasis,
    });
    await tx.filingSignature.update({ where: { id: signature.id }, data: { caseFileId } });
    await enqueue(tx, 'filing.signature-certificate', { documentId: applicationDocumentId, legalBasis });
  }

  // The fee, its payment and the treasury entry are linked to the file.
  await tx.payment.update({ where: { id: payment.id }, data: { caseFileId, ...(receiptDocumentId ? { receiptDocumentId } : {}) } });
  await tx.treasuryEntry.updateMany({ where: { paymentId: payment.id, caseFileId: null }, data: { caseFileId } });
  await tx.feeAssessment.updateMany({ where: { draftId, inputsDigest: payment.inputsDigest, caseFileId: null }, data: { caseFileId } });

  // The referrals, recorded even when none is due.
  for (const referral of referrals) {
    await tx.caseReferral.create({
      data: { caseFileId, target: referral.target, ground: referral.ground, article: referral.article, item: referral.item, reasonCode: referral.reasonCode, ruleSetId: prepared.referralRuleSetId, createdAt: now },
    });
  }

  await tx.filingDraft.update({ where: { id: draftId }, data: { status: 'FILED', filedAt: now, caseFileId, updatedAt: now } });
  await appendEvent(tx, { action: 'filing.submitted', details: { draftId, caseFileId, channel: fresh.channel }, caseFileId, actor, legalBasis });
  await appendEvent(tx, {
    action: 'case.registered',
    details: { caseFileId, draftId, number, code, year, channel: fresh.channel, districtsVersion: districts.version },
    caseFileId,
    actor,
    legalBasis,
  });
  await appendEvent(tx, {
    action: 'case.referrals.reviewed',
    details: { caseFileId, ruleVersion: rules.version, referrals: referrals.length, grounds: groundsText(referrals) },
    caseFileId,
    legalBasis: referralArticles(rules),
  });

  // Who is informed: the filer, and whoever the file is referred to.
  const params = { number: `${String(number)}/${String(code)}/${String(year)}` };
  const target = `/cases/${caseFileId}`;
  const informed = new Set<string>([fresh.ownerUserId, ...(paperLawyer ? [paperLawyer] : [])]);
  for (const userId of informed) {
    await createNotification(tx, { userId, kind: 'INFORMATION', templateKey: 'notifications.case.registered', params, targetPath: target, caseFileId });
  }
  const referredRoles = [...(prosecution ? (['PUBLIC_PROSECUTOR'] as const) : []), ...(commissioner ? (['ROYAL_COMMISSIONER'] as const) : [])];
  if (referredRoles.length > 0) {
    const holders = await tx.roleAssignment.findMany({ where: { role: { in: [...referredRoles] }, courtId: court.id, revokedAt: null }, select: { userId: true } });
    for (const userId of new Set(holders.map((h) => h.userId))) {
      await createNotification(tx, { userId, kind: 'INFORMATION', templateKey: 'notifications.case.referred', params, targetPath: target, caseFileId });
    }
  }
  await enqueue(tx, 'filing.receipt', { caseFileId, legalBasis });
  return { caseFileId, number, code, year, nationalRef };
}

// ---------------------------------------------------------------------------
// The paper filing: «المصادقة على البطاقة وتسليم الوصل» after the counter payment (decisions 59 and 60)

export async function submitDraft(draftId: string, actor: EventActor): Promise<SubmitOutcome> {
  const draft = await loadDraft(draftId);
  if (!draft) return refusedFiling(draftId, actor, 404, 'NOT_FOUND');
  // The electronic draft is signed before its fee and registered by the payment (filings/signing.ts).
  if (draft.channel !== 'PAPER') return refusedFiling(draftId, actor, 409, 'DRAFT_INCOMPLETE');
  const now = clock.now();
  // Nothing blocks the filing (the fee itself was checked by the core).
  if (!filingReady(await checksOf(draft, now))) return refusedFiling(draftId, actor, 409, 'DRAFT_INCOMPLETE');
  const preparation = await prepareRegistration(draft, now);
  if (!preparation.ok) return refusedFiling(draftId, actor, preparation.status, preparation.code);
  const { prepared } = preparation;

  const result = await eventTransaction(async (tx): Promise<SubmitOutcome> => {
    // Under the draft's lock: still open, still paid (memo rows 3 and 6).
    await tx.$queryRaw`SELECT id FROM "FilingDraft" WHERE id = ${draftId}::uuid FOR UPDATE`;
    const fresh = (await loadDraft(draftId, tx)) as DraftWithParts;
    const blocker = await registrationBlocker(tx, fresh, prepared, now, null);
    if (blocker) return { ok: false, status: 409, code: blocker === 'UNSIGNED' ? 'DRAFT_INCOMPLETE' : blocker };
    const intent = coveringIntent(fresh, parseCard(fresh.card), fresh.intents);
    if (!intent?.payment) return { ok: false, status: 409, code: 'DRAFT_INCOMPLETE' };
    const registered = await registerInTransaction(tx, { fresh, prepared, payment: { id: intent.payment.id, inputsDigest: intent.inputsDigest }, signature: null, actor, now });
    return { ok: true, ...registered };
  });
  if (!result.ok) return refusedFiling(draftId, actor, result.status, result.code);
  return result;
}

// ---------------------------------------------------------------------------
// The worker's sweep (decision 120; memo row 42)

/**
 * Registers the electronic drafts paid and signed that are not registered: paid by the previous version
 * of the code during a deployment, or left so by any failure. Under the draft's lock, with the blockers
 * of every registration; no person acts (actor none, level «سكريبت»), the basis is that of the filing.
 * A registration it cannot make is recorded once for the signature and its reason, with a notification
 * to the lawyer, who changes the draft and signs again (signing a paid draft registers it). Run on the
 * worker's tick, never as a job: the previous worker would not know such a job (findings V-13).
 *
 * The drafts whose standing signature has not met a failure come first, the oldest first; those known
 * to fail fill what room is left, so that they never hold back a draft the sweep can register (review
 * F1). It stops between two drafts once the worker is stopping.
 */
export async function registerPaidSignedDrafts(limit = 25, stopping: StopCheck = () => false): Promise<number> {
  const candidates = await getDb().$queryRaw<{ id: string }[]>`
    SELECT d.id::text AS id
      FROM "FilingDraft" d
      JOIN "FilingSignature" s ON s."draftId" = d.id AND s."voidedAt" IS NULL AND s."caseFileId" IS NULL
     WHERE d.status = 'DRAFT' AND d.channel = 'ELECTRONIC'
       AND EXISTS (SELECT 1 FROM "PaymentIntent" i WHERE i."draftId" = d.id AND i.status = 'SUCCEEDED')
     ORDER BY EXISTS (SELECT 1 FROM "Event" e WHERE e.action = 'filing.registration.failed' AND e.details->>'signatureId' = s.id::text), d."createdAt", d.id
     LIMIT ${limit}`;
  let registered = 0;
  for (const { id } of candidates) {
    if (stopping()) break;
    try {
      if ((await registerPaidSigned(id)) === 'REGISTERED') registered += 1;
    } catch (error) {
      log.error('registration sweep failed for a draft', { draftId: id, ...errorFields(error) });
    }
  }
  return registered;
}

/** Why the sweep could not register a draft: a blocker, or a copy the store has not returned within the bound. */
type FailureReason = Blocker | 'DOCUMENT_MISSING';

/**
 * Whether a copy the store does not return may still come back: within SECURITY_POLICY.filing.missingCopyRetryMs
 * of platform time after the later of the settlement and the signature (NEW-1). Stateless, so the same
 * answer on every worker: no count of attempts to keep.
 */
function stillRetryingMissingCopy(draft: DraftWithParts, signedAt: Date, now: Date): boolean {
  const settledAt = draft.intents.flatMap((i) => (i.status === 'SUCCEEDED' && i.payment ? [i.payment.paidAt.getTime()] : []));
  const since = Math.max(signedAt.getTime(), ...settledAt);
  return now.getTime() - since < SECURITY_POLICY.filing.missingCopyRetryMs;
}

async function registerPaidSigned(draftId: string): Promise<'REGISTERED' | 'SKIPPED' | 'FAILED'> {
  const draft = await loadDraft(draftId);
  const row = draft?.signatures.find((s) => s.voidedAt === null && s.caseFileId === null) ?? null;
  if (!draft || draft.status !== 'DRAFT' || draft.channel !== 'ELECTRONIC' || !row) return 'SKIPPED';
  const now = clock.now();
  let reason: FailureReason;
  const signature = await verifiedSignature(draft);
  const preparation = signature ? await prepareRegistration(draft, now) : null;
  if (!signature) reason = 'UNSIGNED';
  else if (preparation && !preparation.ok && preparation.missing) {
    // The store did not return the copy: tried again on the next tick, nothing recorded (F3), within a
    // bound; past it the copy is taken as lost, recorded once and told, and the draft drops to the
    // second group of the sweep, behind the drafts it can register (NEW-1).
    log.warn('registration sweep: the copy was not returned by the store', { draftId });
    if (stillRetryingMissingCopy(draft, row.signedAt, now)) return 'SKIPPED';
    reason = 'DOCUMENT_MISSING';
  } else if (!preparation?.ok) reason = preparation?.code === 'DOCUMENT_CHANGED' ? 'DOCUMENT_CHANGED' : 'DRAFT_INCOMPLETE';
  else {
    const prepared = preparation.prepared;
    const outcome = await eventTransaction(async (tx): Promise<Blocker | Registered> => {
      await tx.$queryRaw`SELECT id FROM "FilingDraft" WHERE id = ${draftId}::uuid FOR UPDATE`;
      const fresh = (await loadDraft(draftId, tx)) as DraftWithParts;
      const blocker = await registrationBlocker(tx, fresh, prepared, now, signature);
      if (blocker) return blocker;
      const intent = coveringIntent(fresh, parseCard(fresh.card), fresh.intents);
      if (!intent?.payment) return 'DRAFT_CHANGED';
      return registerInTransaction(tx, { fresh, prepared, payment: { id: intent.payment.id, inputsDigest: intent.inputsDigest }, signature, actor: null, now });
    });
    if (typeof outcome !== 'string') return 'REGISTERED';
    if (outcome === 'ALREADY_FILED') return 'SKIPPED';
    reason = outcome;
  }
  await recordRegistrationFailure(draft, row.id, reason, now);
  return 'FAILED';
}

/**
 * Recorded once for a signature and its reason, under the event log's lock: a blocker that lasts does not
 * repeat itself, and another blocker met later on the same signature is recorded and told too (F3).
 */
async function recordRegistrationFailure(draft: DraftWithParts, signatureId: string, reason: FailureReason, now: Date): Promise<void> {
  await eventTransaction(async (tx) => {
    const recorded = await tx.$queryRaw<{ n: bigint }[]>`
      SELECT count(*) AS n FROM "Event" WHERE action = 'filing.registration.failed' AND details->>'signatureId' = ${signatureId} AND details->>'reason' = ${reason}`;
    if (Number(recorded[0]?.n ?? 0) > 0) return;
    await appendEvent(tx, { action: 'filing.registration.failed', details: { draftId: draft.id, signatureId, reason }, actor: null, legalBasis: basisOf('filing.draft.submit', now) });
    await createNotification(tx, { userId: draft.ownerUserId, kind: 'INFORMATION', templateKey: 'notifications.filing.registrationFailed', targetPath: `/filings/${draft.id}` });
  });
}
