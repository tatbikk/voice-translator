import 'server-only';
import { authorize, holdsRelation, onCourtSide, type CaseSnapshot, type UserSubject } from '@mahkama/core';
import { getEnv } from '../config/env';
import { getDb } from '../db';
import { CERTIFICATE_TO_ASSESS } from './snapshot';

// «شهادات تنتظر ترتيب أثرها» (Phase 3, lot 6ب-2; decision 142): the certificates filed on the file whose effect nobody has
// drawn yet, for the one who draws it. A read: the effect itself goes through the act's route (case.certificate.assess.*).
// The core decides first, on the act itself: whoever may not draw an effect reads nothing here. What is returned is what
// the rapporteur reads beside the scan: the party, the kind of the envelope, who filed the scan and when, and, from the
// bailiff, the date of his act and the note he wrote (the note is never in the event log).

export const ASSESS_ACTS = ['case.certificate.assess.served', 'case.certificate.assess.refused', 'case.certificate.assess.failed'] as const;

export interface CertificateToAssess {
  readonly envelopeId: string;
  readonly party: string;
  readonly purpose: string;
  readonly source: 'BAILIFF' | 'PAPER';
  /** the bailiff who filed it; null on paper */
  readonly bailiffName: string | null;
  readonly filedAt: Date | null;
  /** the date and hour of the bailiff's act; null on paper */
  readonly actAt: Date | null;
  /** the bailiff's note, as he wrote it; null on paper */
  readonly note: string | null;
  readonly dispatchedAt: Date | null;
  /** the scan, a document of the file */
  readonly documentId: string | null;
}

export async function certificatesToAssess(caseFileId: string, subject: UserSubject, snapshot: CaseSnapshot, now: Date): Promise<CertificateToAssess[]> {
  const env = getEnv();
  const context = { mode: env.mode, demoToolsEnabled: env.demoToolsEnabled, now };
  if (!ASSESS_ACTS.some((code) => authorize(subject, code, { kind: 'case', snapshot }, context).allowed)) return [];
  const db = getDb();
  const rows = await db.envelope.findMany({
    // Never the certificate of a summons superseded by «إعادة الاستدعاء»: it has no effect to draw (F3-47).
    // Nor one calling to a hearing the file left (F4-02), which certificatesOfFormerHearing shows with its reason.
    where: { caseFileId, ...CERTIFICATE_TO_ASSESS, certificate: { isNot: null } },
    orderBy: { dispatchedAt: 'asc' },
    select: {
      id: true,
      partyId: true,
      purpose: true,
      dispatchedAt: true,
      certificate: { select: { source: true, recordedByUserId: true, recordedAt: true, actAt: true, note: true, documentId: true } },
    },
  });
  if (rows.length === 0) return [];
  const [parties, users] = await Promise.all([
    db.caseParty.findMany({ where: { caseFileId, id: { in: rows.map((r) => r.partyId) } }, select: { id: true, displayName: true } }),
    db.user.findMany({ where: { id: { in: rows.flatMap((r) => (r.certificate?.source === 'BAILIFF' ? [r.certificate.recordedByUserId] : [])) } }, select: { id: true, fullName: true } }),
  ]);
  const partyName = new Map(parties.map((p) => [p.id, p.displayName]));
  const userName = new Map(users.map((u) => [u.id, u.fullName]));
  return rows.flatMap((r) => {
    const c = r.certificate;
    if (!c) return [];
    const bailiff = c.source === 'BAILIFF';
    return [
      {
        envelopeId: r.id,
        party: partyName.get(r.partyId) ?? '',
        purpose: r.purpose,
        source: bailiff ? ('BAILIFF' as const) : ('PAPER' as const),
        bailiffName: bailiff ? (userName.get(c.recordedByUserId) ?? null) : null,
        filedAt: c.recordedAt,
        actAt: bailiff ? c.actAt : null,
        note: bailiff ? c.note : null,
        dispatchedAt: r.dispatchedAt,
        documentId: c.documentId,
      },
    ];
  });
}

export interface CertificateOfFormerHearing {
  readonly envelopeId: string;
  readonly party: string;
  readonly filedAt: Date | null;
  /** the hearing it calls to, which the file left */
  readonly hearingAt: Date;
  /** the file left it once its time had come: a service made before it may be lawful (art. 88, para. 3; س128), and its effect is not drawn here yet */
  readonly passed: boolean;
  readonly documentId: string | null;
}

const leftAfter = (hearing: { readonly startsAt: Date; readonly listings: readonly { readonly outcomeAt: Date | null }[] }): boolean => {
  const left = hearing.listings[0]?.outcomeAt;
  return left !== undefined && left !== null && left.getTime() >= hearing.startsAt.getTime();
};

/**
 * The certificates of the summonses to a hearing the file left (F4-02; lot 5أ): no effect is drawn from them while the file's
 * hearing is another, and the rapporteur, who alone summons again, reads why. Nobody else; none once summoned again.
 */
export async function certificatesOfFormerHearing(caseFileId: string, subject: UserSubject, snapshot: CaseSnapshot): Promise<CertificateOfFormerHearing[]> {
  if (!holdsRelation(subject, snapshot, 'RAPPORTEUR')) return [];
  const rows = await getDb().envelope.findMany({
    where: { caseFileId, purpose: 'SUMMONS', status: 'CERTIFICATE_FILED', supersededAt: null, hearingLeft: true },
    orderBy: { dispatchedAt: 'asc' },
    take: 100,
    select: { id: true, party: { select: { displayName: true } }, hearing: { select: { startsAt: true, listings: { where: { caseFileId, outcome: 'MOVED' }, orderBy: { outcomeAt: 'desc' }, take: 1, select: { outcomeAt: true } } } }, certificate: { select: { recordedAt: true, documentId: true } } },
  });
  return rows.flatMap((r) => (r.hearing ? [{ envelopeId: r.id, party: r.party.displayName, filedAt: r.certificate?.recordedAt ?? null, hearingAt: r.hearing.startsAt, passed: leftAfter(r.hearing), documentId: r.certificate?.documentId ?? null }] : []));
}

export interface AssessedCertificateNote {
  readonly envelopeId: string;
  readonly party: string;
  readonly purpose: string;
  readonly outcome: string;
  /** the date and hour of the bailiff's act */
  readonly actAt: Date | null;
  readonly note: string;
}

/**
 * The bailiff's notes of the certificates whose effect was drawn (review of lot 6ب-2, 6B2-R-4; lot 7, F3-34): read by
 * the court's side of the file, as the core says (onCourtSide), so that the panel reads them at the hearing. Never by a
 * party, counsel or the bailiff himself here; never in the event log.
 */
export async function assessedCertificateNotes(caseFileId: string, subject: UserSubject, snapshot: CaseSnapshot): Promise<AssessedCertificateNote[]> {
  if (!onCourtSide(subject, snapshot)) return [];
  const db = getDb();
  const rows = await db.envelope.findMany({
    where: { caseFileId, certificate: { is: { source: 'BAILIFF', outcome: { not: null }, note: { not: null } } } },
    orderBy: { dispatchedAt: 'asc' },
    take: 100,
    select: { id: true, partyId: true, purpose: true, certificate: { select: { outcome: true, actAt: true, note: true } } },
  });
  if (rows.length === 0) return [];
  const parties = await db.caseParty.findMany({ where: { caseFileId, id: { in: rows.map((r) => r.partyId) } }, select: { id: true, displayName: true } });
  const partyName = new Map(parties.map((p) => [p.id, p.displayName]));
  return rows.flatMap((r) =>
    r.certificate?.note && r.certificate.outcome
      ? [{ envelopeId: r.id, party: partyName.get(r.partyId) ?? '', purpose: r.purpose, outcome: r.certificate.outcome, actAt: r.certificate.actAt, note: r.certificate.note }]
      : [],
  );
}
